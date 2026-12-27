export type UserRole = 'lawyer' | 'student' | 'researcher' | 'admin';
export type LanguagePreference = 'auto' | 'en' | 'hi' | 'hinglish';
export type RetrievalMode = 'hybrid' | 'gemini_only' | 'local_search';

export type DocType =
  | 'agreement'
  | 'legislation'
  | 'judgment'
  | 'case_record'
  | 'spreadsheet'
  | 'web_snapshot'
  | 'media_transcript'
  | 'note'
  | 'scan';

export type DocStatus =
  | 'queued'
  | 'processing'
  | 'ready'
  | 'needs_review'
  | 'error'
  | 'disabled'
  | 'deleted';

export type SourceKind = 'upload' | 'paste' | 'web' | 'media' | 'sample';

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  preferredLanguage: Exclude<LanguagePreference, 'auto'>;
}

export interface UserSettings {
  selectedModel: string;
  retrievalMode: RetrievalMode;
  defaultJurisdiction: string;
  responseLanguage: LanguagePreference;
  lastModelCheckAt: string | null;
  lastModelStatus: string | null;
}

export interface EnvStatus {
  NEXT_PUBLIC_SUPABASE_URL: boolean;
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: boolean;
  SUPABASE_SECRET_KEY: boolean;
  GEMINI_API_KEY: boolean;
}

export interface RuntimeConfig {
  mode: 'supabase' | 'local_preview';
  supabaseConfigured: boolean;
  geminiConfigured: boolean;
  siteUrl: string;
  defaultModel: string;
  envStatus?: EnvStatus;
}

export interface CaseRecord {
  id: string;
  ownerId: string;
  title: string;
  matterNumber: string;
  jurisdiction: string;
  courtOrForum: string;
  description: string;
  status: 'active' | 'archived' | 'sample';
  isSample: boolean;
  createdAt: string;
  updatedAt: string;
  documentCount?: number;
}

export interface CollectionRecord {
  id: string;
  caseId: string;
  name: string;
  description: string;
  createdAt: string;
}

export interface UncertainFlag {
  field: string;
  excerpt: string;
  reason: string;
  pageNumber: number;
}

export interface BoundingBox {
  x: number;
  y: number;
  w: number;
  h: number;
  label?: string;
}

export interface DocumentPage {
  id: string;
  documentId: string;
  versionNumber: number;
  pageNumber: number;
  extractionMethod: 'native' | 'gemini_vision' | 'hybrid' | 'spreadsheet' | 'web' | 'transcript' | 'manual_correction';
  qualityScore: number;
  rawText: string;
  cleanedText: string;
  noiseSuppressed: string[];
  uncertainSpans: UncertainFlag[];
  boundingBoxes: BoundingBox[];
  startTimestampSec?: number;
  endTimestampSec?: number;
  needsReview: boolean;
}

export interface DocumentVersion {
  id: string;
  documentId: string;
  versionNumber: number;
  changeSummary: string;
  sha256Hash: string;
  createdAt: string;
}

export interface DocumentRecord {
  id: string;
  caseId: string;
  collectionId: string | null;
  uploadedBy: string;
  title: string;
  docType: DocType;
  sourceKind: SourceKind;
  originalFilename: string | null;
  mimeType: string;
  fileSizeBytes: number;
  sha256Hash: string;
  jurisdiction: string;
  documentDate: string | null;
  effectiveDate: string | null;
  tags: string[];
  currentVersion: number;
  status: DocStatus;
  statusMessage: string;
  isApproved: boolean;
  isSignedVerified: boolean | null;
  hasUncertainFields: boolean;
  uncertainFlags: UncertainFlag[];
  pageCount: number;
  duplicateOf: string | null;
  hasBinaryPreview: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface EvidenceChunk {
  id: string;
  documentId: string;
  caseId: string;
  versionNumber: number;
  pageNumber: number;
  clauseLabel: string;
  docType: DocType;
  jurisdiction: string;
  documentDate: string | null;
  content: string;
  rawExcerpt: string;
  startOffset: number;
  endOffset: number;
  bbox?: BoundingBox | null;
  startTimestampSec?: number;
  endTimestampSec?: number;
  isProvisoOrException: boolean;
  hasNegation: boolean;
  hasUncertainValues: boolean;
  embedding?: number[] | null;
}

export interface IngestionJob {
  id: string;
  caseId: string;
  documentId: string;
  documentTitle?: string;
  jobType: 'ingest' | 'reprocess' | 'ocr_vision' | 'embed' | 'transcribe' | 'web_refresh' | 'purge';
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  progressPct: number;
  currentStep: string;
  batchCursor: number;
  batchSize: number;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WebsiteSource {
  id: string;
  caseId: string;
  documentId: string | null;
  url: string;
  sourceMode: 'page' | 'sitemap';
  refreshIntervalHours: number;
  approvalStatus: 'pending' | 'approved' | 'rejected';
  approvedAt: string | null;
  lastCheckedAt: string | null;
  lastChangedAt: string | null;
  latestContentHash: string;
  latestSnapshot: string;
  previousSnapshot: string;
  statusMessage: string;
  createdAt: string;
}

export interface CitationRef {
  id: string;
  evidenceId: string;
  documentId: string;
  documentTitle: string;
  docType: DocType;
  versionNumber: number;
  pageNumber: number;
  clauseLabel: string;
  quote: string;
  verified: boolean;
  precision: 'exact_text' | 'region_estimate' | 'timestamp' | 'web_snapshot' | 'page_only';
  bbox?: BoundingBox | null;
  startTimestampSec?: number;
  endTimestampSec?: number;
  sourceUrl?: string;
  note?: string;
}

export interface StructuredClaim {
  claim: string;
  category: 'obligation' | 'allegation' | 'finding' | 'optional_service' | 'target' | 'proposal' | 'exception' | 'statutory_rule';
  citationIds: string[];
  uncertainty?: string;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  caseId: string;
  role: 'user' | 'assistant';
  content: string;
  language: string;
  provider: 'gemini' | 'local_search' | 'system';
  modelUsed: string | null;
  claims: StructuredClaim[];
  citations: CitationRef[];
  contraryNotes: string[];
  gaps: string[];
  verificationSummary: {
    verifiedCount?: number;
    omittedCount?: number;
    retriedOnce?: boolean;
    sourceCount?: number;
    providerError?: string;
  };
  editedAt: string | null;
  createdAt: string;
}

export interface ConversationRecord {
  id: string;
  caseId: string;
  userId: string;
  title: string;
  selectedDocumentIds: string[];
  researchMode: string;
  createdAt: string;
  updatedAt: string;
  messageCount?: number;
}

export interface SavedAnswer {
  id: string;
  caseId: string;
  messageId: string | null;
  title: string;
  question: string;
  answerMarkdown: string;
  citations: CitationRef[];
  tags: string[];
  createdAt: string;
}

export interface ResearchTemplate {
  id: string;
  userId: string;
  name: string;
  category: string;
  promptTemplate: string;
  description: string;
  isShared: boolean;
  createdAt: string;
}

export interface ReportRecord {
  id: string;
  caseId: string;
  title: string;
  reportType: string;
  contentMarkdown: string;
  citations: CitationRef[];
  exportFormat: 'pdf' | 'docx' | 'markdown';
  createdAt: string;
}

export interface ModelOption {
  id: string;
  label: string;
  tier: string;
  description: string;
  recommended?: boolean;
}
