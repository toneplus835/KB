import crypto from 'crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  CaseRecord,
  ChatMessage,
  CitationRef,
  CollectionRecord,
  ConversationRecord,
  DocType,
  DocumentPage,
  DocumentRecord,
  DocumentVersion,
  EvidenceChunk,
  IngestionJob,
  ReportRecord,
  ResearchTemplate,
  SavedAnswer,
  SourceKind,
  UserProfile,
  UserSettings,
  WebsiteSource,
} from '../shared/types.ts';
import {
  DEFAULT_GEMINI_MODEL,
  explainGeminiError,
  extractScannedPageWithVision,
  generateEmbedding,
  isGeminiConfigured,
  transcribeAudioWithTimestamps,
} from './gemini.ts';
import { hashPassword, sha256Hex, verifyPassword } from './security.ts';
import {
  chunkPagesIntoEvidence,
  classifyDocumentType,
  cleanNoisyText,
  cosineSimilarity,
  detectSignatureStatus,
  extractDocumentPages,
  keywordScore,
  type ExtractedPageDraft,
} from './textProcessing.ts';
import { generatePdfBufferFromPages, SAMPLE_CASE_BLUEPRINT, SAMPLE_DOCUMENTS } from './sampleData.ts';

interface StoredUser {
  profile: UserProfile;
  passwordHash: string;
  settings: UserSettings;
}

interface StoredFileBlob {
  buffer: Buffer;
  mimeType: string;
  filename: string;
}

const DEFAULT_TEMPLATES: Array<Omit<ResearchTemplate, 'id' | 'userId' | 'createdAt'>> = [
  {
    name: 'Agreement Risk Review',
    category: 'agreement_review',
    description: 'Audit payment terms, termination, force majeure, provisos, missing rates, and unsigned status.',
    promptTemplate:
      'Review the selected agreement and related records. List key obligations, provisos/exceptions, optional services, missing or illegible prices, execution/signature status, and top legal risks with exact citations.',
    isShared: true,
  },
  {
    name: 'Contradiction & Opposing Arguments',
    category: 'opposing_arguments',
    description: 'Surface conflicting clauses, timelines, and arguments the opposing counsel is likely to raise.',
    promptTemplate:
      'Identify all contradictions across the selected documents. Present the strongest arguments for both sides and clearly flag which facts are mere allegations versus corroborated evidence.',
    isShared: true,
  },
  {
    name: 'Chronological Timeline Builder',
    category: 'timeline',
    description: 'Build a date-ordered chronology of events, notices, emails, and recordings.',
    promptTemplate:
      'Build a chronological timeline table of all dates, notices, outages, emails, and transcript timestamps across the selected sources. Flag any conflicting dates or notice deadlines.',
    isShared: true,
  },
  {
    name: 'Law Student Explainer (India)',
    category: 'student_explainer',
    description: 'Plain-language breakdown linking facts to Indian statutory principles.',
    promptTemplate:
      'Explain the legal issues in these documents for an Indian law student. Clearly separate statutory rules, contract clauses, allegations, and missing proof. Avoid predicting court outcomes.',
    isShared: true,
  },
];

export function isSupabaseConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() &&
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() &&
      process.env.SUPABASE_SECRET_KEY?.trim()
  );
}

export function getSupabaseAdmin(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!.trim(),
    process.env.SUPABASE_SECRET_KEY!.trim(),
    { auth: { persistSession: false, autoRefreshToken: false } }
  );
}

export function getSupabaseAnon(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

class LocalWorkspaceStore {
  users = new Map<string, StoredUser>();
  usersByEmail = new Map<string, string>();
  cases = new Map<string, CaseRecord>();
  members = new Map<string, Set<string>>(); // caseId -> Set<userId>
  collections = new Map<string, CollectionRecord>();
  documents = new Map<string, DocumentRecord>();
  versions = new Map<string, DocumentVersion[]>();
  pages = new Map<string, DocumentPage[]>();
  chunks = new Map<string, EvidenceChunk[]>();
  files = new Map<string, StoredFileBlob>();
  jobs = new Map<string, IngestionJob>();
  websites = new Map<string, WebsiteSource>();
  conversations = new Map<string, ConversationRecord>();
  messages = new Map<string, ChatMessage[]>();
  savedAnswers = new Map<string, SavedAnswer>();
  templates = new Map<string, ResearchTemplate>();
  reports = new Map<string, ReportRecord>();
  samplePdfs = new Map<string, Buffer>();
  samplePdfsPromise: Promise<void> | null = null;
  jobRunnerActive = false;

  async ensureSamplePdfs(): Promise<void> {
    if (this.samplePdfs.size > 0) return;
    if (!this.samplePdfsPromise) {
      this.samplePdfsPromise = (async () => {
        for (const bp of SAMPLE_DOCUMENTS) {
          if (bp.mimeType === 'application/pdf') {
            const buf = await generatePdfBufferFromPages(bp.title, bp.pages);
            this.samplePdfs.set(bp.key, buf);
          }
        }
      })().catch((err) => {
        this.samplePdfsPromise = null;
        throw err;
      });
    }
    await this.samplePdfsPromise;
  }

  registerUser(params: { email: string; password: string; fullName: string; role?: UserProfile['role'] }): UserProfile {
    const normEmail = params.email.trim().toLowerCase();
    if (this.usersByEmail.has(normEmail)) {
      throw new Error('An account with this email already exists. Please sign in instead.');
    }
    const id = crypto.randomUUID();
    const profile: UserProfile = {
      id,
      email: normEmail,
      fullName: params.fullName.trim() || normEmail.split('@')[0],
      role: params.role || 'lawyer',
      preferredLanguage: 'en',
    };
    const settings: UserSettings = {
      selectedModel: DEFAULT_GEMINI_MODEL,
      retrievalMode: 'hybrid',
      defaultJurisdiction: 'India',
      responseLanguage: 'auto',
      lastModelCheckAt: null,
      lastModelStatus: null,
    };
    this.users.set(id, { profile, passwordHash: hashPassword(params.password), settings });
    this.usersByEmail.set(normEmail, id);
    return profile;
  }

  authenticateUser(email: string, password: string): UserProfile | null {
    const normEmail = email.trim().toLowerCase();
    const uid = this.usersByEmail.get(normEmail);
    if (!uid) return null;
    const stored = this.users.get(uid);
    if (!stored) return null;
    return verifyPassword(password, stored.passwordHash) ? stored.profile : null;
  }

  getOrCreateDemoUser(): UserProfile {
    const demoEmail = 'chambers.demo@caseleaf.local';
    const existingId = this.usersByEmail.get(demoEmail);
    if (existingId) return this.users.get(existingId)!.profile;
    // Note: demo password is a non-privileged local-preview workspace convenience token
    const id = crypto.randomUUID();
    const profile: UserProfile = {
      id,
      email: demoEmail,
      fullName: 'Adv. Meera Kulkarni (Sample)',
      role: 'lawyer',
      preferredLanguage: 'en',
    };
    this.users.set(id, {
      profile,
      passwordHash: hashPassword(crypto.randomBytes(24).toString('hex')),
      settings: {
        selectedModel: DEFAULT_GEMINI_MODEL,
        retrievalMode: 'hybrid',
        defaultJurisdiction: 'India',
        responseLanguage: 'auto',
        lastModelCheckAt: null,
        lastModelStatus: null,
      },
    });
    this.usersByEmail.set(demoEmail, id);
    return profile;
  }

  getProfile(userId: string): UserProfile | null {
    return this.users.get(userId)?.profile || null;
  }

  getSettings(userId: string): UserSettings {
    return (
      this.users.get(userId)?.settings || {
        selectedModel: DEFAULT_GEMINI_MODEL,
        retrievalMode: 'hybrid',
        defaultJurisdiction: 'India',
        responseLanguage: 'auto',
        lastModelCheckAt: null,
        lastModelStatus: null,
      }
    );
  }

  updateSettings(userId: string, patch: Partial<UserSettings>): UserSettings {
    const stored = this.users.get(userId);
    if (!stored) throw new Error('Account not found.');
    stored.settings = { ...stored.settings, ...patch };
    return stored.settings;
  }

  isMember(caseId: string, userId: string): boolean {
    return Boolean(this.members.get(caseId)?.has(userId));
  }

  listCasesForUser(userId: string): CaseRecord[] {
    const result: CaseRecord[] = [];
    for (const c of this.cases.values()) {
      if (this.isMember(c.id, userId)) {
        const docCount = Array.from(this.documents.values()).filter(
          (d) => d.caseId === c.id && d.status !== 'deleted' && d.status !== 'disabled'
        ).length;
        result.push({ ...c, documentCount: docCount });
      }
    }
    return result.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  createCase(userId: string, input: Partial<CaseRecord> & { title: string }): CaseRecord {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const record: CaseRecord = {
      id,
      ownerId: userId,
      title: input.title.trim(),
      matterNumber: (input.matterNumber || '').trim(),
      jurisdiction: (input.jurisdiction || 'India').trim(),
      courtOrForum: (input.courtOrForum || '').trim(),
      description: (input.description || '').trim(),
      status: input.isSample ? 'sample' : 'active',
      isSample: Boolean(input.isSample),
      createdAt: now,
      updatedAt: now,
    };
    this.cases.set(id, record);
    this.members.set(id, new Set([userId]));
    return record;
  }

  async seedSampleCaseForUser(userId: string): Promise<CaseRecord> {
    const existing = this.listCasesForUser(userId).find((c) => c.isSample);
    if (existing) return existing;

    await this.ensureSamplePdfs();
    const sampleCase = this.createCase(userId, { ...SAMPLE_CASE_BLUEPRINT, isSample: true });
    const now = new Date().toISOString();

    const colContracts: CollectionRecord = {
      id: crypto.randomUUID(),
      caseId: sampleCase.id,
      name: 'Contracts & Addenda',
      description: 'Master services draft and scanned amendment records.',
      createdAt: now,
    };
    const colEvidence: CollectionRecord = {
      id: crypto.randomUUID(),
      caseId: sampleCase.id,
      name: 'Pleadings, Invoices & Audio',
      description: 'Disputed invoices, correspondence logs, and witness briefings.',
      createdAt: now,
    };
    const colLaw: CollectionRecord = {
      id: crypto.randomUUID(),
      caseId: sampleCase.id,
      name: 'Indian Statutes & Procedure',
      description: 'Applicable Contract Act excerpts and web procedure references.',
      createdAt: now,
    };
    this.collections.set(colContracts.id, colContracts);
    this.collections.set(colEvidence.id, colEvidence);
    this.collections.set(colLaw.id, colLaw);

    for (const bp of SAMPLE_DOCUMENTS) {
      const pdfBuf = this.samplePdfs.get(bp.key);
      const rawBuf = pdfBuf || Buffer.from(bp.pages.map((p) => p.text).join('\n\n'), 'utf8');
      const fullRawText = bp.pages.map((p) => p.text).join('\n\n');
      const docId = crypto.randomUUID();

      const processedPages: DocumentPage[] = bp.pages.map((p) => {
        const cleaned = cleanNoisyText(p.text, p.pageNumber);
        return {
          id: crypto.randomUUID(),
          documentId: docId,
          versionNumber: 1,
          pageNumber: p.pageNumber,
          extractionMethod: p.extractionMethod || 'native',
          qualityScore: cleaned.qualityScore,
          rawText: p.text,
          cleanedText: cleaned.cleanedText,
          noiseSuppressed: cleaned.noiseSuppressed,
          uncertainSpans: cleaned.uncertainSpans,
          boundingBoxes: cleaned.uncertainSpans.length > 0
            ? [{ x: 0.08, y: 0.25, w: 0.84, h: 0.24, label: 'Uncertain / Contradictory Text' }]
            : [],
          startTimestampSec: p.startTimestampSec,
          endTimestampSec: p.endTimestampSec,
          needsReview: cleaned.needsReview,
        };
      });

      const allFlags = processedPages.flatMap((p) => p.uncertainSpans);
      const hasUncertain = allFlags.length > 0;
      const collectionId =
        bp.docType === 'agreement' || bp.docType === 'scan'
          ? colContracts.id
          : bp.docType === 'legislation' || bp.docType === 'web_snapshot'
            ? colLaw.id
            : colEvidence.id;

      const doc: DocumentRecord = {
        id: docId,
        caseId: sampleCase.id,
        collectionId,
        uploadedBy: userId,
        title: bp.title,
        docType: bp.docType,
        sourceKind: bp.sourceKind,
        originalFilename: bp.filename,
        mimeType: bp.mimeType,
        fileSizeBytes: rawBuf.length,
        sha256Hash: sha256Hex(rawBuf),
        jurisdiction: 'India',
        documentDate: bp.documentDate,
        effectiveDate: bp.documentDate,
        tags: bp.tags,
        currentVersion: 1,
        status: hasUncertain ? 'needs_review' : 'ready',
        statusMessage: hasUncertain
          ? `Indexed with ${allFlags.length} flagged item(s) requiring human verification.`
          : 'Ready for verified retrieval and citation.',
        isApproved: true,
        isSignedVerified: detectSignatureStatus(fullRawText),
        hasUncertainFields: hasUncertain,
        uncertainFlags: allFlags,
        pageCount: processedPages.length,
        duplicateOf: null,
        hasBinaryPreview: Boolean(pdfBuf),
        createdAt: now,
        updatedAt: now,
      };

      this.documents.set(docId, doc);
      this.files.set(docId, { buffer: rawBuf, mimeType: bp.mimeType, filename: bp.filename });
      this.pages.set(docId, processedPages);
      this.versions.set(docId, [
        {
          id: crypto.randomUUID(),
          documentId: docId,
          versionNumber: 1,
          changeSummary: 'Fictional sample evidence loaded',
          sha256Hash: doc.sha256Hash,
          createdAt: now,
        },
      ]);

      const pageDrafts: ExtractedPageDraft[] = processedPages.map((p) => ({
        pageNumber: p.pageNumber,
        rawText: p.rawText,
        cleanedText: p.cleanedText,
        qualityScore: p.qualityScore,
        noiseSuppressed: p.noiseSuppressed,
        uncertainSpans: p.uncertainSpans,
        extractionMethod: p.extractionMethod,
        needsReview: p.needsReview,
        startTimestampSec: p.startTimestampSec,
        endTimestampSec: p.endTimestampSec,
      }));

      const rawChunks = chunkPagesIntoEvidence({
        documentId: docId,
        caseId: sampleCase.id,
        versionNumber: 1,
        docType: doc.docType,
        jurisdiction: doc.jurisdiction,
        documentDate: doc.documentDate,
        pages: pageDrafts,
      });
      this.chunks.set(
        docId,
        rawChunks.map((c) => ({ ...c, id: crypto.randomUUID() }))
      );

      if (bp.sourceUrl) {
        const wsId = crypto.randomUUID();
        this.websites.set(wsId, {
          id: wsId,
          caseId: sampleCase.id,
          documentId: docId,
          url: bp.sourceUrl,
          sourceMode: 'page',
          refreshIntervalHours: 168,
          approvalStatus: 'approved',
          approvedAt: now,
          lastCheckedAt: now,
          lastChangedAt: now,
          latestContentHash: sha256Hex(fullRawText),
          latestSnapshot: fullRawText,
          previousSnapshot: 'Section 12A — Initial placeholder draft prior to 2026 refresh.',
          statusMessage: 'Approved snapshot linked to sample matter.',
          createdAt: now,
        });
      }
    }

    // Seed shared research templates once for this user
    for (const tpl of DEFAULT_TEMPLATES) {
      const id = crypto.randomUUID();
      this.templates.set(id, { ...tpl, id, userId, createdAt: now });
    }

    // Create an initial conversation ready for immediate exploration
    const conv = this.createConversation(userId, sampleCase.id, 'Force majeure & unpaid dues review');
    const welcomeDocs = this.listDocuments(sampleCase.id, userId).map((d) => d.id);
    conv.selectedDocumentIds = welcomeDocs;

    return sampleCase;
  }

  listCollections(caseId: string, userId: string): CollectionRecord[] {
    if (!this.isMember(caseId, userId)) return [];
    return Array.from(this.collections.values()).filter((c) => c.caseId === caseId);
  }

  createCollection(caseId: string, userId: string, name: string, description = ''): CollectionRecord {
    if (!this.isMember(caseId, userId)) throw new Error('Access denied to this case.');
    const col: CollectionRecord = {
      id: crypto.randomUUID(),
      caseId,
      name: name.trim(),
      description: description.trim(),
      createdAt: new Date().toISOString(),
    };
    this.collections.set(col.id, col);
    return col;
  }

  listDocuments(caseId: string, userId: string, includeDisabled = false): DocumentRecord[] {
    if (!this.isMember(caseId, userId)) return [];
    return Array.from(this.documents.values())
      .filter((d) => d.caseId === caseId && d.status !== 'deleted' && (includeDisabled || d.status !== 'disabled'))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  getDocument(docId: string, userId: string): DocumentRecord | null {
    const doc = this.documents.get(docId);
    if (!doc || doc.status === 'deleted' || doc.status === 'disabled') return null;
    if (!this.isMember(doc.caseId, userId)) return null;
    return doc;
  }

  getDocumentFile(docId: string, userId: string): StoredFileBlob | null {
    const doc = this.getDocument(docId, userId);
    if (!doc) return null;
    return this.files.get(docId) || null;
  }

  getDocumentPages(docId: string, userId: string): DocumentPage[] {
    const doc = this.getDocument(docId, userId);
    if (!doc) return [];
    return (this.pages.get(docId) || [])
      .filter((p) => p.versionNumber === doc.currentVersion)
      .sort((a, b) => a.pageNumber - b.pageNumber);
  }

  getDocumentVersions(docId: string, userId: string): DocumentVersion[] {
    const doc = this.getDocument(docId, userId);
    if (!doc) return [];
    return (this.versions.get(docId) || []).sort((a, b) => b.versionNumber - a.versionNumber);
  }

  queueUploadDocument(params: {
    caseId: string;
    userId: string;
    title: string;
    filename: string;
    mimeType: string;
    buffer: Buffer;
    sourceKind: SourceKind;
    collectionId?: string | null;
    tags?: string[];
    documentDate?: string | null;
    jurisdiction?: string;
    replaceDocumentId?: string;
  }): { document: DocumentRecord; job: IngestionJob; isDuplicate: boolean } {
    if (!this.isMember(params.caseId, params.userId)) {
      throw new Error('Access denied to this case.');
    }

    const hash = sha256Hex(params.buffer);
    const now = new Date().toISOString();
    const existingDuplicate = !params.replaceDocumentId
      ? this.listDocuments(params.caseId, params.userId).find((d) => d.sha256Hash === hash)
      : undefined;

    let doc: DocumentRecord;
    if (params.replaceDocumentId) {
      const target = this.getDocument(params.replaceDocumentId, params.userId);
      if (!target) throw new Error('Target document not found.');
      target.currentVersion += 1;
      target.sha256Hash = hash;
      target.mimeType = params.mimeType;
      target.fileSizeBytes = params.buffer.length;
      target.originalFilename = params.filename;
      target.status = 'queued';
      target.statusMessage = `Version ${target.currentVersion} queued for reprocessing.`;
      target.updatedAt = now;
      doc = target;
    } else {
      const id = crypto.randomUUID();
      doc = {
        id,
        caseId: params.caseId,
        collectionId: params.collectionId || null,
        uploadedBy: params.userId,
        title: params.title.trim() || params.filename,
        docType: params.sourceKind === 'media' ? 'media_transcript' : params.sourceKind === 'web' ? 'web_snapshot' : params.sourceKind === 'paste' ? 'note' : 'case_record',
        sourceKind: params.sourceKind,
        originalFilename: params.filename,
        mimeType: params.mimeType,
        fileSizeBytes: params.buffer.length,
        sha256Hash: hash,
        jurisdiction: params.jurisdiction || 'India',
        documentDate: params.documentDate || null,
        effectiveDate: params.documentDate || null,
        tags: params.tags || [],
        currentVersion: 1,
        status: 'queued',
        statusMessage: 'Queued for text extraction and indexing.',
        isApproved: true,
        isSignedVerified: null,
        hasUncertainFields: false,
        uncertainFlags: [],
        pageCount: 0,
        duplicateOf: existingDuplicate ? existingDuplicate.id : null,
        hasBinaryPreview: params.mimeType === 'application/pdf' || params.mimeType.startsWith('image/') || params.mimeType.startsWith('audio/') || params.mimeType.startsWith('video/'),
        createdAt: now,
        updatedAt: now,
      };
      this.documents.set(id, doc);
    }

    this.files.set(doc.id, {
      buffer: params.buffer,
      mimeType: params.mimeType,
      filename: params.filename,
    });

    const job: IngestionJob = {
      id: crypto.randomUUID(),
      caseId: params.caseId,
      documentId: doc.id,
      documentTitle: doc.title,
      jobType: params.sourceKind === 'media' ? 'transcribe' : params.replaceDocumentId ? 'reprocess' : 'ingest',
      status: 'queued',
      progressPct: 5,
      currentStep: 'Queued',
      batchCursor: 0,
      batchSize: 8,
      attempts: 0,
      maxAttempts: 3,
      lastError: null,
      createdAt: now,
      updatedAt: now,
    };
    this.jobs.set(job.id, job);

    // Kick off async background processing without blocking the upload response
    setTimeout(() => {
      void this.runPendingJobs();
    }, 30);

    return { document: doc, job, isDuplicate: Boolean(existingDuplicate) };
  }

  async runPendingJobs(): Promise<void> {
    if (this.jobRunnerActive) return;
    this.jobRunnerActive = true;
    try {
      const pending = Array.from(this.jobs.values())
        .filter((j) => j.status === 'queued' && j.attempts < j.maxAttempts)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

      for (const job of pending) {
        await this.executeSingleJob(job);
      }
    } finally {
      this.jobRunnerActive = false;
    }
  }

  private async executeSingleJob(job: IngestionJob): Promise<void> {
    const doc = this.documents.get(job.documentId);
    if (!doc || doc.status === 'deleted' || doc.status === 'disabled') {
      job.status = 'cancelled';
      job.currentStep = 'Cancelled — source was deleted';
      job.updatedAt = new Date().toISOString();
      return;
    }

    job.status = 'running';
    job.attempts += 1;
    job.progressPct = 20;
    job.currentStep = 'Extracting source content';
    job.updatedAt = new Date().toISOString();
    doc.status = 'processing';
    doc.statusMessage = 'Reading pages and checking scan clarity...';

    try {
      const blob = this.files.get(doc.id);
      if (!blob) throw new Error('Stored source file is missing.');

      let drafts: ExtractedPageDraft[] = [];

      if (doc.sourceKind === 'media' || blob.mimeType.startsWith('audio/') || blob.mimeType.startsWith('video/')) {
        job.currentStep = 'Transcribing media with timestamps';
        job.progressPct = 40;
        if (isGeminiConfigured()) {
          const segments = await transcribeAudioWithTimestamps({ buffer: blob.buffer, mimeType: blob.mimeType });
          drafts = segments.map((seg, idx) => {
            const cleaned = cleanNoisyText(seg.text, idx + 1);
            return {
              pageNumber: idx + 1,
              rawText: seg.text,
              cleanedText: cleaned.cleanedText,
              qualityScore: cleaned.qualityScore,
              noiseSuppressed: cleaned.noiseSuppressed,
              uncertainSpans: cleaned.uncertainSpans,
              extractionMethod: 'transcript',
              needsReview: cleaned.needsReview,
              startTimestampSec: seg.startSec,
              endTimestampSec: seg.endSec,
            };
          });
        } else {
          drafts = [{
            pageNumber: 1,
            rawText: `[Media uploaded: ${blob.filename}. Transcription requires GEMINI_API_KEY.]`,
            cleanedText: `Media file "${blob.filename}" is saved privately. Configure GEMINI_API_KEY in Settings > Secrets and click Reprocess to generate timestamped transcripts.`,
            qualityScore: 0.4,
            noiseSuppressed: [],
            uncertainSpans: [{
              field: 'Transcription Pending',
              excerpt: blob.filename,
              reason: 'GEMINI_API_KEY is unavailable, so audio/video transcription could not run.',
              pageNumber: 1,
            }],
            extractionMethod: 'transcript',
            needsReview: true,
            startTimestampSec: 0,
            endTimestampSec: 0,
          }];
        }
      } else {
        const extracted = await extractDocumentPages(blob.buffer, blob.mimeType, blob.filename);
        drafts = extracted.pages;

        // Run Gemini Vision only on unclear / scanned pages when Gemini is configured
        if (extracted.needsVisionPages.length > 0 && isGeminiConfigured() && (blob.mimeType.startsWith('image/') || blob.mimeType === 'application/pdf')) {
          job.currentStep = `Inspecting ${extracted.needsVisionPages.length} unclear page(s) with Gemini Vision`;
          job.progressPct = 55;
          const userSettings = this.getSettings(doc.uploadedBy);
          for (const pageNum of extracted.needsVisionPages.slice(0, 4)) {
            try {
              const ocr = await extractScannedPageWithVision({
                buffer: blob.buffer,
                mimeType: blob.mimeType,
                pageNumber: pageNum,
                model: userSettings.selectedModel,
              });
              const idx = drafts.findIndex((p) => p.pageNumber === pageNum);
              if (idx >= 0 && ocr.cleanedText) {
                const rechecked = cleanNoisyText(ocr.rawText || ocr.cleanedText, pageNum);
                const extraFlags = ocr.uncertainNotes.map((note) => ({
                  field: 'Vision OCR Flag',
                  excerpt: note.slice(0, 140),
                  reason: 'Flagged by visual extraction. Verify against original scan.',
                  pageNumber: pageNum,
                }));
                drafts[idx] = {
                  ...drafts[idx],
                  rawText: ocr.rawText || drafts[idx].rawText,
                  cleanedText: ocr.cleanedText,
                  extractionMethod: 'gemini_vision',
                  noiseSuppressed: rechecked.noiseSuppressed,
                  uncertainSpans: [...rechecked.uncertainSpans, ...extraFlags].slice(0, 15),
                  qualityScore: Math.max(0.65, rechecked.qualityScore),
                  needsReview: extraFlags.length > 0 || rechecked.needsReview,
                };
              }
            } catch {
              // Keep native draft flagged for review; do not crash entire document job
            }
          }
        }
      }

      const combinedText = drafts.map((d) => d.cleanedText || d.rawText).join('\n\n');
      doc.docType = classifyDocumentType(doc.title, combinedText, doc.mimeType, doc.sourceKind);
      doc.isSignedVerified = detectSignatureStatus(combinedText);
      doc.pageCount = drafts.length;

      const versionPages: DocumentPage[] = drafts.map((d) => ({
        id: crypto.randomUUID(),
        documentId: doc.id,
        versionNumber: doc.currentVersion,
        pageNumber: d.pageNumber,
        extractionMethod: d.extractionMethod,
        qualityScore: d.qualityScore,
        rawText: d.rawText,
        cleanedText: d.cleanedText,
        noiseSuppressed: d.noiseSuppressed,
        uncertainSpans: d.uncertainSpans,
        boundingBoxes: d.uncertainSpans.length > 0 ? [{ x: 0.08, y: 0.2, w: 0.84, h: 0.18, label: 'Flagged region' }] : [],
        startTimestampSec: d.startTimestampSec,
        endTimestampSec: d.endTimestampSec,
        needsReview: d.needsReview,
      }));

      const prevPages = (this.pages.get(doc.id) || []).filter((p) => p.versionNumber !== doc.currentVersion);
      this.pages.set(doc.id, [...prevPages, ...versionPages]);

      const versionList = this.versions.get(doc.id) || [];
      versionList.push({
        id: crypto.randomUUID(),
        documentId: doc.id,
        versionNumber: doc.currentVersion,
        changeSummary: doc.currentVersion === 1 ? 'Initial ingestion' : `Reprocessed version ${doc.currentVersion}`,
        sha256Hash: doc.sha256Hash,
        createdAt: new Date().toISOString(),
      });
      this.versions.set(doc.id, versionList);

      // Build clause-aware evidence chunks and embed in bounded batch when Gemini is available
      job.currentStep = 'Indexing clauses and embeddings';
      job.progressPct = 78;
      const chunkDrafts = chunkPagesIntoEvidence({
        documentId: doc.id,
        caseId: doc.caseId,
        versionNumber: doc.currentVersion,
        docType: doc.docType,
        jurisdiction: doc.jurisdiction,
        documentDate: doc.documentDate,
        pages: drafts,
      });

      const indexedChunks: EvidenceChunk[] = [];
      for (let i = 0; i < chunkDrafts.length; i += 1) {
        const chunk = chunkDrafts[i];
        let embedding: number[] | null = null;
        if (isGeminiConfigured() && i < 12) {
          embedding = await generateEmbedding(chunk.content);
        }
        indexedChunks.push({ ...chunk, id: crypto.randomUUID(), embedding });
      }
      this.chunks.set(doc.id, indexedChunks);

      // Check deletion guard again before marking Ready
      const latestDoc = this.documents.get(job.documentId);
      if (!latestDoc || latestDoc.status === 'deleted' || latestDoc.status === 'disabled') {
        this.chunks.delete(job.documentId);
        this.pages.delete(job.documentId);
        job.status = 'cancelled';
        job.updatedAt = new Date().toISOString();
        return;
      }

      const allFlags = versionPages.flatMap((p) => p.uncertainSpans);
      doc.uncertainFlags = allFlags;
      doc.hasUncertainFields = allFlags.length > 0;
      doc.status = allFlags.length > 0 ? 'needs_review' : 'ready';
      doc.statusMessage =
        allFlags.length > 0
          ? `Indexed (${indexedChunks.length} passages). ${allFlags.length} item(s) flagged for manual review.`
          : `Ready (${indexedChunks.length} passages indexed).`;
      doc.updatedAt = new Date().toISOString();

      job.status = 'completed';
      job.progressPct = 100;
      job.currentStep = doc.status === 'needs_review' ? 'Indexed — review flagged items' : 'Ready';
      job.lastError = null;
      job.updatedAt = new Date().toISOString();
    } catch (err) {
      const msg = explainGeminiError(err);
      job.lastError = msg;
      job.updatedAt = new Date().toISOString();
      if (job.attempts < job.maxAttempts) {
        job.status = 'queued';
        job.currentStep = `Retrying (attempt ${job.attempts + 1}/${job.maxAttempts})`;
      } else {
        job.status = 'failed';
        job.currentStep = 'Failed after retries';
        doc.status = 'error';
        doc.statusMessage = msg;
        doc.updatedAt = new Date().toISOString();
      }
    }
  }

  correctDocumentPage(docId: string, userId: string, pageNumber: number, correctedText: string): DocumentPage {
    const doc = this.getDocument(docId, userId);
    if (!doc) throw new Error('Document not found or access denied.');
    const list = this.pages.get(docId) || [];
    const target = list.find((p) => p.versionNumber === doc.currentVersion && p.pageNumber === pageNumber);
    if (!target) throw new Error('Page not found.');

    target.cleanedText = correctedText.trim();
    target.extractionMethod = 'manual_correction';
    const rechecked = cleanNoisyText(target.cleanedText, pageNumber);
    target.uncertainSpans = rechecked.uncertainSpans;
    target.needsReview = rechecked.uncertainSpans.length > 0;

    // Rebuild chunks for this document version cleanly
    const currentPages = this.getDocumentPages(docId, userId);
    const updatedChunks = chunkPagesIntoEvidence({
      documentId: doc.id,
      caseId: doc.caseId,
      versionNumber: doc.currentVersion,
      docType: doc.docType,
      jurisdiction: doc.jurisdiction,
      documentDate: doc.documentDate,
      pages: currentPages.map((p) => ({
        pageNumber: p.pageNumber,
        rawText: p.rawText,
        cleanedText: p.cleanedText,
        qualityScore: p.qualityScore,
        noiseSuppressed: p.noiseSuppressed,
        uncertainSpans: p.uncertainSpans,
        extractionMethod: p.extractionMethod,
        needsReview: p.needsReview,
        startTimestampSec: p.startTimestampSec,
        endTimestampSec: p.endTimestampSec,
      })),
    });
    this.chunks.set(docId, updatedChunks.map((c) => ({ ...c, id: crypto.randomUUID() })));

    const allFlags = currentPages.flatMap((p) => p.uncertainSpans);
    doc.uncertainFlags = allFlags;
    doc.hasUncertainFields = allFlags.length > 0;
    doc.status = allFlags.length > 0 ? 'needs_review' : 'ready';
    doc.statusMessage = 'Updated with manual correction and re-indexed.';
    doc.updatedAt = new Date().toISOString();
    return target;
  }

  reprocessDocument(docId: string, userId: string): IngestionJob {
    const doc = this.getDocument(docId, userId);
    if (!doc) throw new Error('Document not found or access denied.');
    const blob = this.files.get(docId);
    if (!blob) throw new Error('Source file missing.');
    const { job } = this.queueUploadDocument({
      caseId: doc.caseId,
      userId,
      title: doc.title,
      filename: blob.filename,
      mimeType: blob.mimeType,
      buffer: blob.buffer,
      sourceKind: doc.sourceKind,
      replaceDocumentId: doc.id,
    });
    return job;
  }

  deleteAndPurgeDocument(docId: string, userId: string): boolean {
    const doc = this.documents.get(docId);
    if (!doc || !this.isMember(doc.caseId, userId)) return false;
    // Immediately disable so no active query, preview, citation, or export can access it
    doc.status = 'deleted';
    doc.isApproved = false;
    doc.updatedAt = new Date().toISOString();
    // Purge derived data & stored binary
    this.chunks.delete(docId);
    this.pages.delete(docId);
    this.versions.delete(docId);
    this.files.delete(docId);
    for (const conv of this.conversations.values()) {
      conv.selectedDocumentIds = conv.selectedDocumentIds.filter((id) => id !== docId);
    }
    return true;
  }

  listJobs(caseId: string, userId: string): IngestionJob[] {
    if (!this.isMember(caseId, userId)) return [];
    return Array.from(this.jobs.values())
      .filter((j) => j.caseId === caseId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 30);
  }

  async retrieveEvidence(params: {
    caseId: string;
    userId: string;
    query: string;
    selectedDocumentIds?: string[];
    jurisdiction?: string;
    dateFrom?: string;
    dateTo?: string;
    broadSummary?: boolean;
    queryEmbedding?: number[] | null;
    limit?: number;
  }): Promise<Array<EvidenceChunk & { documentTitle: string; sourceUrl?: string; score: number; keywordScore: number; semanticScore: number }>> {
    if (!this.isMember(params.caseId, params.userId)) return [];

    const selectedSet =
      params.selectedDocumentIds && params.selectedDocumentIds.length > 0
        ? new Set(params.selectedDocumentIds)
        : null;

    const allowedDocs = Array.from(this.documents.values()).filter((d) => {
      if (d.caseId !== params.caseId) return false;
      if (d.status !== 'ready' && d.status !== 'needs_review') return false;
      if (!d.isApproved) return false;
      if (selectedSet && !selectedSet.has(d.id)) return false;
      if (params.jurisdiction && params.jurisdiction !== 'All' && !d.jurisdiction.toLowerCase().includes(params.jurisdiction.toLowerCase())) {
        return false;
      }
      if (params.dateFrom && d.documentDate && d.documentDate < params.dateFrom) return false;
      if (params.dateTo && d.documentDate && d.documentDate > params.dateTo) return false;
      return true;
    });

    const websiteByDoc = new Map<string, string>();
    for (const ws of this.websites.values()) {
      if (ws.documentId && ws.approvalStatus === 'approved') {
        websiteByDoc.set(ws.documentId, ws.url);
      }
    }

    const candidates: Array<EvidenceChunk & { documentTitle: string; sourceUrl?: string; score: number; keywordScore: number; semanticScore: number }> = [];
    for (const doc of allowedDocs) {
      const docChunks = (this.chunks.get(doc.id) || []).filter((c) => c.versionNumber === doc.currentVersion);
      for (const chunk of docChunks) {
        const kw = keywordScore(params.query, chunk.content, chunk.clauseLabel);
        const sem = params.queryEmbedding && chunk.embedding ? cosineSimilarity(params.queryEmbedding, chunk.embedding) : 0;
        // Boost provisos, contradictions, and exceptions slightly during reranking
        const rerankBoost = (chunk.isProvisoOrException ? 0.08 : 0) + (chunk.hasNegation ? 0.06 : 0) + (chunk.hasUncertainValues ? 0.05 : 0);
        const combined = params.broadSummary ? 0.4 + rerankBoost : sem * 0.58 + kw * 0.42 + rerankBoost;

        candidates.push({
          ...chunk,
          documentTitle: doc.title,
          sourceUrl: websiteByDoc.get(doc.id),
          score: combined,
          keywordScore: kw,
          semanticScore: sem,
        });
      }
    }

    // Critical requirement: ZERO keyword matches must NEVER block Gemini!
    // Sort by combined score, falling back to full selected-source coverage so Gemini still sees approved docs.
    candidates.sort((a, b) => b.score - a.score || a.pageNumber - b.pageNumber);
    const maxItems = params.limit ?? (params.broadSummary ? 24 : 14);
    return candidates.slice(0, maxItems);
  }

  listConversations(caseId: string, userId: string): ConversationRecord[] {
    if (!this.isMember(caseId, userId)) return [];
    return Array.from(this.conversations.values())
      .filter((c) => c.caseId === caseId && c.userId === userId)
      .map((c) => ({ ...c, messageCount: (this.messages.get(c.id) || []).length }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  getConversation(conversationId: string, userId: string): ConversationRecord | null {
    const conv = this.conversations.get(conversationId);
    if (!conv || conv.userId !== userId || !this.isMember(conv.caseId, userId)) return null;
    return conv;
  }

  createConversation(userId: string, caseId: string, title = 'New Research', selectedDocumentIds?: string[]): ConversationRecord {
    if (!this.isMember(caseId, userId)) throw new Error('Access denied to this case.');
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const defaultDocs =
      selectedDocumentIds && selectedDocumentIds.length > 0
        ? selectedDocumentIds
        : this.listDocuments(caseId, userId).map((d) => d.id);
    const conv: ConversationRecord = {
      id,
      caseId,
      userId,
      title,
      selectedDocumentIds: defaultDocs,
      researchMode: 'general',
      createdAt: now,
      updatedAt: now,
    };
    this.conversations.set(id, conv);
    this.messages.set(id, []);
    return conv;
  }

  deleteConversation(conversationId: string, userId: string): boolean {
    const conv = this.getConversation(conversationId, userId);
    if (!conv) return false;
    this.conversations.delete(conversationId);
    this.messages.delete(conversationId);
    return true;
  }

  getMessages(conversationId: string, userId: string): ChatMessage[] {
    const conv = this.getConversation(conversationId, userId);
    if (!conv) return [];
    return this.messages.get(conversationId) || [];
  }

  appendMessage(conversationId: string, userId: string, msg: Omit<ChatMessage, 'id' | 'createdAt' | 'editedAt'>): ChatMessage {
    const conv = this.getConversation(conversationId, userId);
    if (!conv) throw new Error('Conversation not found or access denied.');
    const full: ChatMessage = {
      ...msg,
      id: crypto.randomUUID(),
      editedAt: null,
      createdAt: new Date().toISOString(),
    };
    const list = this.messages.get(conversationId) || [];
    list.push(full);
    this.messages.set(conversationId, list);
    conv.updatedAt = full.createdAt;
    if (conv.title === 'New Research' && msg.role === 'user') {
      conv.title = msg.content.trim().slice(0, 62) || 'New Research';
    }
    return full;
  }

  editMessage(conversationId: string, messageId: string, userId: string, newContent: string): ChatMessage | null {
    const conv = this.getConversation(conversationId, userId);
    if (!conv) return null;
    const list = this.messages.get(conversationId) || [];
    const target = list.find((m) => m.id === messageId && m.role === 'user');
    if (!target) return null;
    target.content = newContent.trim();
    target.editedAt = new Date().toISOString();
    conv.updatedAt = target.editedAt;
    return target;
  }

  deleteMessage(conversationId: string, messageId: string, userId: string): boolean {
    const conv = this.getConversation(conversationId, userId);
    if (!conv) return false;
    const list = this.messages.get(conversationId) || [];
    const idx = list.findIndex((m) => m.id === messageId);
    if (idx === -1) return false;
    list.splice(idx, 1);
    this.messages.set(conversationId, list);
    return true;
  }

  listSavedAnswers(caseId: string, userId: string): SavedAnswer[] {
    if (!this.isMember(caseId, userId)) return [];
    return Array.from(this.savedAnswers.values())
      .filter((s) => s.caseId === caseId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  saveAnswer(userId: string, input: Omit<SavedAnswer, 'id' | 'createdAt'>): SavedAnswer {
    if (!this.isMember(input.caseId, userId)) throw new Error('Access denied.');
    const item: SavedAnswer = { ...input, id: crypto.randomUUID(), createdAt: new Date().toISOString() };
    this.savedAnswers.set(item.id, item);
    return item;
  }

  deleteSavedAnswer(id: string, userId: string): boolean {
    const item = this.savedAnswers.get(id);
    if (!item || !this.isMember(item.caseId, userId)) return false;
    return this.savedAnswers.delete(id);
  }

  listTemplates(userId: string): ResearchTemplate[] {
    return Array.from(this.templates.values())
      .filter((t) => t.userId === userId || t.isShared)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  createTemplate(userId: string, input: { name: string; category: string; promptTemplate: string; description: string }): ResearchTemplate {
    const tpl: ResearchTemplate = {
      id: crypto.randomUUID(),
      userId,
      name: input.name.trim(),
      category: input.category,
      promptTemplate: input.promptTemplate.trim(),
      description: input.description.trim(),
      isShared: false,
      createdAt: new Date().toISOString(),
    };
    this.templates.set(tpl.id, tpl);
    return tpl;
  }

  deleteTemplate(id: string, userId: string): boolean {
    const tpl = this.templates.get(id);
    if (!tpl || tpl.userId !== userId) return false;
    return this.templates.delete(id);
  }

  listWebsites(caseId: string, userId: string): WebsiteSource[] {
    if (!this.isMember(caseId, userId)) return [];
    return Array.from(this.websites.values())
      .filter((w) => w.caseId === caseId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  listReports(caseId: string, userId: string): ReportRecord[] {
    if (!this.isMember(caseId, userId)) return [];
    return Array.from(this.reports.values())
      .filter((r) => r.caseId === caseId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  createReport(userId: string, input: Omit<ReportRecord, 'id' | 'createdAt'>): ReportRecord {
    if (!this.isMember(input.caseId, userId)) throw new Error('Access denied.');
    const rep: ReportRecord = { ...input, id: crypto.randomUUID(), createdAt: new Date().toISOString() };
    this.reports.set(rep.id, rep);
    return rep;
  }

  filterValidCitations(citations: CitationRef[], userId: string): CitationRef[] {
    return citations.filter((cit) => Boolean(this.getDocument(cit.documentId, userId)));
  }

  findSuggestedQuestions(caseId: string, userId: string, selectedIds?: string[]): string[] {
    const docs = this.listDocuments(caseId, userId).filter(
      (d) => !selectedIds || selectedIds.length === 0 || selectedIds.includes(d.id)
    );
    const hasScan = docs.some((d) => d.docType === 'scan' || d.hasUncertainFields);
    const hasAgreement = docs.some((d) => d.docType === 'agreement');
    const hasLegislation = docs.some((d) => d.docType === 'legislation');
    const hasMedia = docs.some((d) => d.docType === 'media_transcript');

    const suggestions: string[] = [];
    if (hasAgreement && hasScan) {
      suggestions.push('Where do the Master Agreement and Scanned Addendum contradict each other on Force Majeure notice?');
    }
    if (hasScan) {
      suggestions.push('Which prices, signatures, or terms are illegible, missing, or unsigned — and what must we verify?');
    }
    if (hasMedia) {
      suggestions.push('Build a chronological timeline combining the invoice, emails, and warehouse manager recording.');
    }
    if (hasLegislation) {
      suggestions.push('Explain how Sections 56, 73, and 74 of the Indian Contract Act apply here for a law student.');
    }
    if (suggestions.length === 0 && docs.length > 0) {
      suggestions.push('Summarize key obligations, exceptions, and disputed claims across the selected sources.');
      suggestions.push('What opposing arguments could the other side raise from these records?');
    }
    return suggestions.slice(0, 4);
  }
}

export const localStore = new LocalWorkspaceStore();
