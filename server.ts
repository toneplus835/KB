import { getEnvStatus } from './server/env.ts';

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import type { CitationRef, DocType, LanguagePreference, RetrievalMode, StructuredClaim, UserProfile } from './shared/types.ts';
import {
  ALLOWED_MIME_TYPES,
  MAX_UPLOAD_BYTES,
  assertSafePublicUrl,
  clearSessionCookie,
  extractBearerOrCookieToken,
  makeExpiringDownloadToken,
  safeErrorMessage,
  sanitizeFilename,
  setSessionCookie,
  sha256Hex,
  signSessionToken,
  verifyCsrfHeader,
  verifyExpiringDownloadToken,
  verifySessionToken,
} from './server/security.ts';
import {
  DEFAULT_GEMINI_MODEL,
  discoverModels,
  explainGeminiError,
  generateEmbedding,
  generateLegalDraft,
  isGeminiConfigured,
  testGeminiConnection,
} from './server/gemini.ts';
import { extractSitemapUrls, stripHtmlToText, verifyQuoteExistsInSource } from './server/textProcessing.ts';
import { getSupabaseAnon, isSupabaseConfigured, localStore } from './server/store.ts';
import { buildDocxExport, buildPdfExport } from './server/exports.ts';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

interface AuthedRequest extends Request {
  user?: UserProfile;
}

function getSiteUrl(req: Request): string {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, '');
  const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'http';
  const host = (req.headers['x-forwarded-host'] as string) || req.headers.host || `localhost:${PORT}`;
  return `${proto.split(',')[0].trim()}://${host.split(',')[0].trim()}`;
}

async function resolveAuthenticatedUser(req: Request): Promise<UserProfile | null> {
  const token = extractBearerOrCookieToken(req);
  if (!token) return null;

  const payload = verifySessionToken(token);
  if (payload && payload.mode === 'local') {
    return localStore.getProfile(payload.uid);
  }

  // If Supabase token was signed directly by Supabase Auth
  const anon = getSupabaseAnon();
  if (anon && isSupabaseConfigured()) {
    const { data, error } = await anon.auth.getUser(token);
    if (!error && data.user) {
      return {
        id: data.user.id,
        email: data.user.email || '',
        fullName: (data.user.user_metadata?.full_name as string) || (data.user.email || '').split('@')[0],
        role: 'lawyer',
        preferredLanguage: 'en',
      };
    }
  }
  return null;
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  if (!verifyCsrfHeader(req)) {
    res.status(403).json({ error: 'Cross-site request verification failed.' });
    return;
  }
  const user = await resolveAuthenticatedUser(req);
  if (!user) {
    res.status(401).json({ error: 'Please sign in to access this workspace.' });
    return;
  }
  req.user = user;
  next();
}

function handleError(res: Response, err: unknown, status = 400): void {
  res.status(status).json({ error: safeErrorMessage(err) });
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Strict baseline security headers (no X-Frame-Options so AI Studio preview iframe works)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.use('/api', express.json({ limit: '2mb' }));

  // -------------------------------------------------------------------------
  // Public Config
  // -------------------------------------------------------------------------
  app.get('/api/config', (req, res) => {
    res.json({
      mode: isSupabaseConfigured() ? 'supabase' : 'local_preview',
      supabaseConfigured: isSupabaseConfigured(),
      geminiConfigured: isGeminiConfigured(),
      siteUrl: getSiteUrl(req),
      defaultModel: DEFAULT_GEMINI_MODEL,
      envStatus: getEnvStatus(),
    });
  });

  // -------------------------------------------------------------------------
  // Auth Routes
  // -------------------------------------------------------------------------
  const isJsonRequest = (req: Request): boolean => {
    const ct = req.headers['content-type'] || '';
    return ct.toLowerCase().includes('application/json');
  };

  const registerSchema = z.object({
    email: z.string({ error: 'Please enter your email address.' }).trim().toLowerCase().email('Please enter a valid email address.').max(180),
    password: z.string({ error: 'Please enter a password.' }).min(8, 'Password must be at least 8 characters.').max(128),
    fullName: z.string({ error: 'Please enter your full name.' }).trim().min(1, 'Please enter your full name.').max(120),
    role: z.enum(['lawyer', 'student', 'researcher']).optional().default('lawyer'),
  });

  app.post('/api/auth/register', async (req, res) => {
    if (!verifyCsrfHeader(req) && !isJsonRequest(req)) {
      res.status(403).json({ error: 'Request origin check failed. Please refresh the page and try again.' });
      return;
    }
    const parsed = registerSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration details.' });
      return;
    }
    try {
      const { email, password, fullName, role } = parsed.data;
      if (isSupabaseConfigured()) {
        const anon = getSupabaseAnon()!;
        const { data, error } = await anon.auth.signUp({
          email,
          password,
          options: {
            emailRedirectTo: `${getSiteUrl(req)}/`,
            data: { full_name: fullName, role: role || 'lawyer' },
          },
        });
        if (error) {
          handleError(res, error.message, 400);
          return;
        }
        if (data.session?.access_token) {
          setSessionCookie(res, data.session.access_token);
        }
        res.status(201).json({
          requiresEmailConfirmation: !data.session,
          message: data.session
            ? 'Account created and signed in.'
            : 'Check your email inbox to confirm your account before signing in.',
          user: data.user
            ? { id: data.user.id, email: data.user.email, fullName, role: role || 'lawyer', preferredLanguage: 'en' }
            : null,
          token: data.session?.access_token,
        });
        return;
      }

      const user = localStore.registerUser({ email, password, fullName, role });
      await localStore.seedSampleCaseForUser(user.id);
      const token = signSessionToken({ uid: user.id, email: user.email, mode: 'local' });
      setSessionCookie(res, token);
      res.status(201).json({
        requiresEmailConfirmation: false,
        message: 'Account created in Local Preview Workspace with a fictional Indian sample dispute ready to explore.',
        user,
        token,
      });
    } catch (err) {
      handleError(res, err, 400);
    }
  });

  const loginSchema = z.object({
    email: z.string({ error: 'Please enter your email address.' }).trim().toLowerCase().email('Please enter a valid email address.'),
    password: z.string({ error: 'Please enter your password.' }).min(1, 'Please enter your password.'),
  });

  app.post('/api/auth/login', async (req, res) => {
    if (!verifyCsrfHeader(req) && !isJsonRequest(req)) {
      res.status(403).json({ error: 'Request origin check failed. Please refresh the page and try again.' });
      return;
    }
    const parsed = loginSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Please enter a valid email and password.' });
      return;
    }
    try {
      const { email, password } = parsed.data;
      if (isSupabaseConfigured()) {
        const anon = getSupabaseAnon()!;
        const { data, error } = await anon.auth.signInWithPassword({ email, password });
        if (error || !data.session) {
          res.status(401).json({ error: error?.message || 'Invalid email or password.' });
          return;
        }
        setSessionCookie(res, data.session.access_token);
        const user: UserProfile = {
          id: data.user.id,
          email: data.user.email || email,
          fullName: (data.user.user_metadata?.full_name as string) || email.split('@')[0],
          role: 'lawyer',
          preferredLanguage: 'en',
        };
        res.json({ user, token: data.session.access_token });
        return;
      }

      const user = localStore.authenticateUser(email, password);
      if (!user) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }
      const token = signSessionToken({ uid: user.id, email: user.email, mode: 'local' });
      setSessionCookie(res, token);
      res.json({ user, token });
    } catch (err) {
      handleError(res, err, 500);
    }
  });

  app.post('/api/auth/demo', async (req, res) => {
    if (!verifyCsrfHeader(req) && !isJsonRequest(req)) {
      res.status(403).json({ error: 'Request origin check failed. Please refresh the page and try again.' });
      return;
    }
    try {
      const user = localStore.getOrCreateDemoUser();
      await localStore.seedSampleCaseForUser(user.id);
      const token = signSessionToken({ uid: user.id, email: user.email, mode: 'local' });
      setSessionCookie(res, token);
      res.json({ user, token });
    } catch (err) {
      handleError(res, err, 500);
    }
  });

  app.post('/api/auth/reset', async (req, res) => {
    if (!verifyCsrfHeader(req) && !isJsonRequest(req)) {
      res.status(403).json({ error: 'Request origin check failed. Please refresh the page and try again.' });
      return;
    }
    const email = z.string({ error: 'Please enter a valid email address.' }).trim().toLowerCase().email('Please enter a valid email address.').safeParse(req.body?.email);
    if (!email.success) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (isSupabaseConfigured()) {
      const anon = getSupabaseAnon()!;
      const { error } = await anon.auth.resetPasswordForEmail(email.data, {
        redirectTo: `${getSiteUrl(req)}/`,
      });
      if (error) {
        handleError(res, error.message, 400);
        return;
      }
      res.json({ message: 'Password reset link sent. Check your inbox and ensure your Supabase Site URL matches this app.' });
      return;
    }
    res.json({
      message: 'Password reset emails require Supabase Auth to be connected. In Local Preview Mode, register a new account to test fresh sign-in.',
    });
  });

  app.post('/api/auth/logout', (_req, res) => {
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    res.json({
      user,
      settings: localStore.getSettings(user.id),
    });
  });

  // -------------------------------------------------------------------------
  // Settings & Gemini Model Discovery
  // -------------------------------------------------------------------------
  app.get('/api/settings', requireAuth, (req: AuthedRequest, res) => {
    res.json({
      settings: localStore.getSettings(req.user!.id),
      geminiConfigured: isGeminiConfigured(),
      supabaseConfigured: isSupabaseConfigured(),
      envStatus: getEnvStatus(),
    });
  });

  const settingsSchema = z.object({
    selectedModel: z.string().min(2).max(80).optional(),
    retrievalMode: z.enum(['hybrid', 'gemini_only', 'local_search']).optional(),
    defaultJurisdiction: z.string().min(2).max(60).optional(),
    responseLanguage: z.enum(['auto', 'en', 'hi', 'hinglish']).optional(),
  });

  app.patch('/api/settings', requireAuth, (req: AuthedRequest, res) => {
    const parsed = settingsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid settings payload.' });
      return;
    }
    const updated = localStore.updateSettings(req.user!.id, parsed.data as {
      selectedModel?: string;
      retrievalMode?: RetrievalMode;
      defaultJurisdiction?: string;
      responseLanguage?: LanguagePreference;
    });
    res.json({ settings: updated });
  });

  app.get('/api/gemini/models', requireAuth, async (_req, res) => {
    res.json(await discoverModels());
  });

  app.post('/api/gemini/test', requireAuth, async (req: AuthedRequest, res) => {
    const model = typeof req.body?.model === 'string' ? req.body.model : localStore.getSettings(req.user!.id).selectedModel;
    const result = await testGeminiConnection(model);
    localStore.updateSettings(req.user!.id, {
      lastModelCheckAt: new Date().toISOString(),
      lastModelStatus: result.ok ? `Connected (${result.model}, ${result.latencyMs}ms)` : `Unavailable: ${result.message}`,
    });
    res.json(result);
  });

  // -------------------------------------------------------------------------
  // Cases
  // -------------------------------------------------------------------------
  app.get('/api/cases', requireAuth, (req: AuthedRequest, res) => {
    res.json({ cases: localStore.listCasesForUser(req.user!.id) });
  });

  const caseSchema = z.object({
    title: z.string().min(2).max(160),
    matterNumber: z.string().max(80).optional(),
    jurisdiction: z.string().max(80).optional(),
    courtOrForum: z.string().max(140).optional(),
    description: z.string().max(800).optional(),
  });

  app.post('/api/cases', requireAuth, (req: AuthedRequest, res) => {
    const parsed = caseSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please provide a valid case title.' });
      return;
    }
    const record = localStore.createCase(req.user!.id, parsed.data);
    res.status(201).json({ caseRecord: record });
  });

  app.post('/api/cases/sample', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const sample = await localStore.seedSampleCaseForUser(req.user!.id);
      res.json({ caseRecord: sample });
    } catch (err) {
      handleError(res, err, 500);
    }
  });

  // -------------------------------------------------------------------------
  // Knowledge Base, Collections, Upload & Resumable Jobs
  // -------------------------------------------------------------------------
  app.get('/api/cases/:caseId/documents', requireAuth, (req: AuthedRequest, res) => {
    const caseId = String(req.params.caseId);
    if (!localStore.isMember(caseId, req.user!.id)) {
      res.status(403).json({ error: 'You do not have access to this case.' });
      return;
    }
    res.json({
      documents: localStore.listDocuments(caseId, req.user!.id),
      collections: localStore.listCollections(caseId, req.user!.id),
      jobs: localStore.listJobs(caseId, req.user!.id),
    });
  });

  app.post('/api/cases/:caseId/collections', requireAuth, (req: AuthedRequest, res) => {
    const caseId = String(req.params.caseId);
    const name = z.string().min(2).max(80).safeParse(req.body?.name);
    if (!name.success) {
      res.status(400).json({ error: 'Enter a collection name.' });
      return;
    }
    try {
      const col = localStore.createCollection(caseId, req.user!.id, name.data, typeof req.body?.description === 'string' ? req.body.description : '');
      res.status(201).json({ collection: col });
    } catch (err) {
      handleError(res, err, 403);
    }
  });

  const uploadJsonParser = express.json({ limit: '56mb' });
  app.post('/api/cases/:caseId/documents/upload', requireAuth, uploadJsonParser, (req: AuthedRequest, res) => {
    const caseId = String(req.params.caseId);
    if (!localStore.isMember(caseId, req.user!.id)) {
      res.status(403).json({ error: 'You do not have access to this case.' });
      return;
    }

    const schema = z.object({
      title: z.string().min(1).max(180),
      filename: z.string().max(180).optional(),
      mimeType: z.string().max(120).optional(),
      base64Content: z.string().optional(),
      pastedText: z.string().max(500000).optional(),
      collectionId: z.string().nullable().optional(),
      tags: z.array(z.string().max(40)).max(12).optional(),
      documentDate: z.string().nullable().optional(),
      jurisdiction: z.string().max(60).optional(),
      replaceDocumentId: z.string().optional(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid upload payload.' });
      return;
    }

    try {
      const { title, pastedText, base64Content, collectionId, tags, documentDate, jurisdiction, replaceDocumentId } = parsed.data;
      let buffer: Buffer;
      let mimeType: string;
      let filename: string;
      let sourceKind: 'upload' | 'paste' | 'media' = 'upload';

      if (pastedText && pastedText.trim()) {
        buffer = Buffer.from(pastedText.trim(), 'utf8');
        mimeType = 'text/plain';
        filename = sanitizeFilename(`${title}.txt`);
        sourceKind = 'paste';
      } else if (base64Content) {
        mimeType = (parsed.data.mimeType || 'application/octet-stream').toLowerCase().trim();
        if (!ALLOWED_MIME_TYPES.has(mimeType)) {
          res.status(400).json({ error: `Unsupported file type (${mimeType}). Supported: PDF, DOCX, TXT, MD, CSV, XLSX, PNG, JPG, WEBP, MP3, WAV, MP4, WEBM.` });
          return;
        }
        buffer = Buffer.from(base64Content, 'base64');
        if (buffer.length === 0 || buffer.length > MAX_UPLOAD_BYTES) {
          res.status(400).json({ error: 'File must be between 1 byte and 50 MB.' });
          return;
        }
        filename = sanitizeFilename(parsed.data.filename || title);
        if (mimeType.startsWith('audio/') || mimeType.startsWith('video/')) sourceKind = 'media';
      } else {
        res.status(400).json({ error: 'Provide either a file or pasted text.' });
        return;
      }

      const result = localStore.queueUploadDocument({
        caseId,
        userId: req.user!.id,
        title,
        filename,
        mimeType,
        buffer,
        sourceKind,
        collectionId,
        tags,
        documentDate,
        jurisdiction,
        replaceDocumentId,
      });

      res.status(201).json(result);
    } catch (err) {
      handleError(res, err, 400);
    }
  });

  app.get('/api/documents/:docId/detail', requireAuth, (req: AuthedRequest, res) => {
    const docId = String(req.params.docId);
    const doc = localStore.getDocument(docId, req.user!.id);
    if (!doc) {
      res.status(404).json({ error: 'Document not found, deleted, or access denied.' });
      return;
    }
    const token = makeExpiringDownloadToken(doc.id, req.user!.id, 300);
    res.json({
      document: doc,
      pages: localStore.getDocumentPages(doc.id, req.user!.id),
      versions: localStore.getDocumentVersions(doc.id, req.user!.id),
      downloadUrl: `/api/documents/${encodeURIComponent(doc.id)}/file?token=${encodeURIComponent(token)}`,
      expiresInSeconds: 300,
    });
  });

  app.get('/api/documents/:docId/file', async (req: AuthedRequest, res) => {
    const docId = String(req.params.docId);
    let userId: string | null = null;

    if (typeof req.query.token === 'string') {
      const verified = verifyExpiringDownloadToken(req.query.token);
      if (verified && verified.docId === docId) {
        userId = verified.userId;
      }
    }
    if (!userId) {
      const user = await resolveAuthenticatedUser(req);
      userId = user?.id || null;
    }
    if (!userId) {
      res.status(401).json({ error: 'Download link expired or unauthorized.' });
      return;
    }

    const blob = localStore.getDocumentFile(docId, userId);
    if (!blob) {
      res.status(404).json({ error: 'File unavailable, deleted, or access denied.' });
      return;
    }

    res.setHeader('Content-Type', blob.mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${sanitizeFilename(blob.filename)}"`);
    res.setHeader('Cache-Control', 'private, max-age=60');
    res.send(blob.buffer);
  });

  app.patch('/api/documents/:docId', requireAuth, (req: AuthedRequest, res) => {
    const docId = String(req.params.docId);
    const doc = localStore.getDocument(docId, req.user!.id);
    if (!doc) {
      res.status(404).json({ error: 'Document not found or access denied.' });
      return;
    }
    try {
      if (typeof req.body?.correctedText === 'string' && typeof req.body?.pageNumber === 'number') {
        const updatedPage = localStore.correctDocumentPage(docId, req.user!.id, req.body.pageNumber, req.body.correctedText);
        res.json({ document: localStore.getDocument(docId, req.user!.id), page: updatedPage });
        return;
      }
      if (typeof req.body?.title === 'string' && req.body.title.trim()) doc.title = req.body.title.trim().slice(0, 180);
      if (Array.isArray(req.body?.tags)) doc.tags = req.body.tags.filter((t: unknown) => typeof t === 'string').slice(0, 12);
      if (typeof req.body?.isApproved === 'boolean') doc.isApproved = req.body.isApproved;
      if (typeof req.body?.collectionId === 'string' || req.body?.collectionId === null) doc.collectionId = req.body.collectionId;
      doc.updatedAt = new Date().toISOString();
      res.json({ document: doc });
    } catch (err) {
      handleError(res, err, 400);
    }
  });

  app.post('/api/documents/:docId/reprocess', requireAuth, (req: AuthedRequest, res) => {
    try {
      const job = localStore.reprocessDocument(String(req.params.docId), req.user!.id);
      res.json({ job });
    } catch (err) {
      handleError(res, err, 400);
    }
  });

  app.delete('/api/documents/:docId', requireAuth, (req: AuthedRequest, res) => {
    const ok = localStore.deleteAndPurgeDocument(String(req.params.docId), req.user!.id);
    if (!ok) {
      res.status(404).json({ error: 'Document not found or access denied.' });
      return;
    }
    res.json({ ok: true, message: 'Source disabled immediately and derived data purged.' });
  });

  app.get('/api/cases/:caseId/jobs', requireAuth, (req: AuthedRequest, res) => {
    const caseId = String(req.params.caseId);
    if (!localStore.isMember(caseId, req.user!.id)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    res.json({ jobs: localStore.listJobs(caseId, req.user!.id) });
  });

  app.post('/api/jobs/run', requireAuth, async (_req, res) => {
    await localStore.runPendingJobs();
    res.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // Website Sources & Sitemap Import (Protected against private network SSRF)
  // -------------------------------------------------------------------------
  app.get('/api/cases/:caseId/websites', requireAuth, (req: AuthedRequest, res) => {
    const caseId = String(req.params.caseId);
    if (!localStore.isMember(caseId, req.user!.id)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    res.json({ websites: localStore.listWebsites(caseId, req.user!.id) });
  });

  app.post('/api/cases/:caseId/websites/import', requireAuth, async (req: AuthedRequest, res) => {
    const caseId = String(req.params.caseId);
    if (!localStore.isMember(caseId, req.user!.id)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const schema = z.object({
      url: z.string().url().max(500),
      sourceMode: z.enum(['page', 'sitemap']).default('page'),
      refreshIntervalHours: z.number().int().min(1).max(720).default(168),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter a valid public https:// or http:// URL.' });
      return;
    }

    try {
      const safeUrl = await assertSafePublicUrl(parsed.data.url);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 9000);
      const fetchRes = await fetch(safeUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: { 'User-Agent': 'CaseleafAI-ResearchFetcher/1.0' },
      });
      clearTimeout(timer);

      if (fetchRes.status >= 300 && fetchRes.status < 400) {
        res.status(400).json({ error: 'Redirected URLs must be imported directly so we can verify public network safety.' });
        return;
      }
      if (!fetchRes.ok) {
        res.status(400).json({ error: `Remote site refused or returned HTTP ${fetchRes.status}.` });
        return;
      }

      const rawBody = (await fetchRes.text()).slice(0, 300000);
      const extractedText =
        parsed.data.sourceMode === 'sitemap'
          ? `Sitemap URLs discovered (up to 12):\n${extractSitemapUrls(rawBody, 12).join('\n') || 'No <loc> entries found.'}`
          : stripHtmlToText(rawBody).slice(0, 25000);

      const now = new Date().toISOString();
      const wsId = crypto.randomUUID();
      const record = {
        id: wsId,
        caseId,
        documentId: null as string | null,
        url: safeUrl.toString(),
        sourceMode: parsed.data.sourceMode,
        refreshIntervalHours: parsed.data.refreshIntervalHours,
        approvalStatus: 'pending' as const,
        approvedAt: null,
        lastCheckedAt: now,
        lastChangedAt: now,
        latestContentHash: sha256Hex(extractedText),
        latestSnapshot: extractedText,
        previousSnapshot: '',
        statusMessage: 'Snapshot fetched safely. Review and approve before adding to research retrieval.',
        createdAt: now,
      };
      localStore.websites.set(wsId, record);
      res.status(201).json({ website: record });
    } catch (err) {
      handleError(res, err, 400);
    }
  });

  app.post('/api/websites/:id/approve', requireAuth, (req: AuthedRequest, res) => {
    const ws = localStore.websites.get(String(req.params.id));
    if (!ws || !localStore.isMember(ws.caseId, req.user!.id)) {
      res.status(404).json({ error: 'Website source not found or access denied.' });
      return;
    }
    const decision = req.body?.approved === false ? 'rejected' : 'approved';
    ws.approvalStatus = decision;
    ws.approvedAt = new Date().toISOString();

    if (decision === 'approved') {
      const host = new URL(ws.url).hostname;
      const result = localStore.queueUploadDocument({
        caseId: ws.caseId,
        userId: req.user!.id,
        title: `Web Snapshot — ${host}`,
        filename: `${host}_snapshot.txt`,
        mimeType: 'text/plain',
        buffer: Buffer.from(`Source URL: ${ws.url}\nCaptured: ${ws.lastCheckedAt}\n\n${ws.latestSnapshot}`, 'utf8'),
        sourceKind: 'web',
        tags: ['Web Snapshot', 'Approved'],
        replaceDocumentId: ws.documentId || undefined,
      });
      ws.documentId = result.document.id;
      ws.statusMessage = 'Approved and queued for indexing in knowledge base.';
    } else {
      ws.statusMessage = 'Rejected. Excluded from retrieval.';
    }

    res.json({ website: ws });
  });

  app.post('/api/websites/:id/refresh', requireAuth, async (req: AuthedRequest, res) => {
    const ws = localStore.websites.get(String(req.params.id));
    if (!ws || !localStore.isMember(ws.caseId, req.user!.id)) {
      res.status(404).json({ error: 'Website source not found or access denied.' });
      return;
    }
    try {
      const safeUrl = await assertSafePublicUrl(ws.url);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 9000);
      const fetchRes = await fetch(safeUrl.toString(), { redirect: 'manual', signal: controller.signal });
      clearTimeout(timer);
      if (!fetchRes.ok) {
        res.status(400).json({ error: `Site returned HTTP ${fetchRes.status}.` });
        return;
      }
      const nextText = stripHtmlToText((await fetchRes.text()).slice(0, 300000)).slice(0, 25000);
      const nextHash = sha256Hex(nextText);
      const changed = nextHash !== ws.latestContentHash;
      ws.lastCheckedAt = new Date().toISOString();
      if (changed) {
        ws.previousSnapshot = ws.latestSnapshot;
        ws.latestSnapshot = nextText;
        ws.latestContentHash = nextHash;
        ws.lastChangedAt = ws.lastCheckedAt;
        ws.approvalStatus = 'pending';
        ws.statusMessage = 'Content changed since last snapshot. Re-approval required before retrieval.';
      } else {
        ws.statusMessage = 'Checked cleanly — no changes detected.';
      }
      res.json({ website: ws, changed });
    } catch (err) {
      handleError(res, err, 400);
    }
  });

  // -------------------------------------------------------------------------
  // Conversations, Messages, Verified Chat & Local Search
  // -------------------------------------------------------------------------
  app.get('/api/cases/:caseId/conversations', requireAuth, (req: AuthedRequest, res) => {
    const caseId = String(req.params.caseId);
    if (!localStore.isMember(caseId, req.user!.id)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    let list = localStore.listConversations(caseId, req.user!.id);
    if (q) {
      list = list.filter((conv) => {
        if (conv.title.toLowerCase().includes(q)) return true;
        return localStore.getMessages(conv.id, req.user!.id).some((m) => m.content.toLowerCase().includes(q));
      });
    }
    res.json({ conversations: list });
  });

  app.post('/api/cases/:caseId/conversations', requireAuth, (req: AuthedRequest, res) => {
    try {
      const conv = localStore.createConversation(
        req.user!.id,
        String(req.params.caseId),
        typeof req.body?.title === 'string' ? req.body.title.slice(0, 120) : 'New Research',
        Array.isArray(req.body?.selectedDocumentIds) ? req.body.selectedDocumentIds : undefined
      );
      res.status(201).json({ conversation: conv });
    } catch (err) {
      handleError(res, err, 403);
    }
  });

  app.delete('/api/conversations/:id', requireAuth, (req: AuthedRequest, res) => {
    const ok = localStore.deleteConversation(String(req.params.id), req.user!.id);
    res.json({ ok });
  });

  app.get('/api/conversations/:id/messages', requireAuth, (req: AuthedRequest, res) => {
    const conv = localStore.getConversation(String(req.params.id), req.user!.id);
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found or access denied.' });
      return;
    }
    // Scrub any citations pointing to deleted documents on read!
    const safeMessages = localStore.getMessages(conv.id, req.user!.id).map((m) => ({
      ...m,
      citations: localStore.filterValidCitations(m.citations, req.user!.id),
    }));
    res.json({ conversation: conv, messages: safeMessages });
  });

  app.patch('/api/conversations/:id/messages/:messageId', requireAuth, (req: AuthedRequest, res) => {
    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
    if (!content) {
      res.status(400).json({ error: 'Message content cannot be empty.' });
      return;
    }
    const updated = localStore.editMessage(String(req.params.id), String(req.params.messageId), req.user!.id, content);
    if (!updated) {
      res.status(404).json({ error: 'Message not found or cannot be edited.' });
      return;
    }
    res.json({ message: updated });
  });

  app.delete('/api/conversations/:id/messages/:messageId', requireAuth, (req: AuthedRequest, res) => {
    const ok = localStore.deleteMessage(String(req.params.id), String(req.params.messageId), req.user!.id);
    res.json({ ok });
  });

  app.get('/api/cases/:caseId/suggestions', requireAuth, (req: AuthedRequest, res) => {
    const caseId = String(req.params.caseId);
    const ids = typeof req.query.docs === 'string' && req.query.docs ? req.query.docs.split(',').filter(Boolean) : undefined;
    res.json({ suggestions: localStore.findSuggestedQuestions(caseId, req.user!.id, ids) });
  });

  const chatSchema = z.object({
    caseId: z.string(),
    conversationId: z.string().optional(),
    question: z.string().min(1).max(6000),
    selectedDocumentIds: z.array(z.string()).optional(),
    jurisdiction: z.string().max(60).optional(),
    dateFrom: z.string().max(20).optional(),
    dateTo: z.string().max(20).optional(),
    researchMode: z.string().max(40).default('general'),
    language: z.enum(['auto', 'en', 'hi', 'hinglish']).optional(),
    forceLocalSearch: z.boolean().optional(),
    skipAppendUserMessage: z.boolean().optional(),
  });

  app.post('/api/chat', requireAuth, async (req: AuthedRequest, res) => {
    const parsed = chatSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter a valid research question.' });
      return;
    }

    const user = req.user!;
    const { caseId, question, selectedDocumentIds, jurisdiction, dateFrom, dateTo, researchMode, forceLocalSearch, skipAppendUserMessage } = parsed.data;
    if (!localStore.isMember(caseId, user.id)) {
      res.status(403).json({ error: 'Access denied to this case.' });
      return;
    }

    const settings = localStore.getSettings(user.id);
    const language = parsed.data.language || settings.responseLanguage || 'auto';
    const conv =
      (parsed.data.conversationId && localStore.getConversation(parsed.data.conversationId, user.id)) ||
      localStore.createConversation(user.id, caseId, question.slice(0, 62), selectedDocumentIds);

    if (selectedDocumentIds) {
      conv.selectedDocumentIds = selectedDocumentIds.filter((id) => Boolean(localStore.getDocument(id, user.id)));
    }
    conv.researchMode = researchMode;

    if (!skipAppendUserMessage) {
      localStore.appendMessage(conv.id, user.id, {
        conversationId: conv.id,
        caseId,
        role: 'user',
        content: question,
        language,
        provider: 'system',
        modelUsed: null,
        claims: [],
        citations: [],
        contraryNotes: [],
        gaps: [],
        verificationSummary: {},
      });
    }

    const priorHistory = localStore.getMessages(conv.id, user.id).slice(-7, -1).map((m) => ({ role: m.role, content: m.content }));
    const isBroadSummary = /\b(summar|overview|all\s+clause|entire|full\s+review|timeline|chronolog|risk\s+review|compare\s+all)\b/i.test(question);

    // Build effective retrieval query resolving short follow-ups ("what about it?", "is that signed?")
    const retrievalQuery =
      question.length < 48 && priorHistory.length > 0
        ? `${priorHistory[priorHistory.length - 1].content.slice(0, 180)} ${question}`
        : question;

    const queryEmbedding = !forceLocalSearch && isGeminiConfigured() ? await generateEmbedding(retrievalQuery) : null;
    const evidence = await localStore.retrieveEvidence({
      caseId,
      userId: user.id,
      query: retrievalQuery,
      selectedDocumentIds: conv.selectedDocumentIds,
      jurisdiction,
      dateFrom,
      dateTo,
      broadSummary: isBroadSummary,
      queryEmbedding,
    });

    // Separate explicit Local Search mode (also used if user clicks "Run Local Search" when Gemini is unavailable)
    if (forceLocalSearch || settings.retrievalMode === 'local_search') {
      const matched = evidence.filter((e) => e.keywordScore > 0 || isBroadSummary).slice(0, 6);
      const citations: CitationRef[] = matched.map((e, idx) => ({
        id: `cit-${idx + 1}`,
        evidenceId: e.id,
        documentId: e.documentId,
        documentTitle: e.documentTitle,
        docType: e.docType,
        versionNumber: e.versionNumber,
        pageNumber: e.pageNumber,
        clauseLabel: e.clauseLabel,
        quote: e.content.slice(0, 260),
        verified: true,
        precision: e.startTimestampSec !== undefined ? 'timestamp' : e.sourceUrl ? 'web_snapshot' : e.bbox ? 'region_estimate' : 'exact_text',
        bbox: e.bbox || null,
        startTimestampSec: e.startTimestampSec,
        endTimestampSec: e.endTimestampSec,
        sourceUrl: e.sourceUrl,
      }));

      const content =
        matched.length > 0
          ? `**Local Keyword Search Results** (${matched.length} matching passages from approved sources — no AI synthesis was run):\n\n` +
            matched.map((e, idx) => `**${idx + 1}. ${e.documentTitle}** (${e.clauseLabel}, p. ${e.pageNumber}) [${idx + 1}]\n> ${e.content.slice(0, 280).replace(/\n+/g, ' ')}`).join('\n\n')
          : 'No exact keyword matches were found in the currently selected sources. Try broadening your terms or connecting Gemini for semantic research.';

      const saved = localStore.appendMessage(conv.id, user.id, {
        conversationId: conv.id,
        caseId,
        role: 'assistant',
        content,
        language,
        provider: 'local_search',
        modelUsed: null,
        claims: [],
        citations,
        contraryNotes: [],
        gaps: ['Local search ranks keywords only. Connect Gemini for verified synthesis, Hindi/Hinglish reasoning, and contradiction analysis.'],
        verificationSummary: { verifiedCount: citations.length, omittedCount: 0, retriedOnce: false, sourceCount: new Set(matched.map((m) => m.documentId)).size },
      });

      res.json({ conversation: conv, message: saved, suggestedFollowUps: localStore.findSuggestedQuestions(caseId, user.id, conv.selectedDocumentIds) });
      return;
    }

    // Primary path: Gemini via @google/genai (NEVER mask failures with fake answers!)
    if (!isGeminiConfigured()) {
      const saved = localStore.appendMessage(conv.id, user.id, {
        conversationId: conv.id,
        caseId,
        role: 'assistant',
        content:
          '**Gemini is currently unavailable** because `GEMINI_API_KEY` is not configured on the server.\n\nNo AI answer was generated. You can add the key in **Settings > Secrets** (or Vercel Environment Variables) and test the connection in **Settings**, or click **Run Local Search** below to inspect matching passages directly.',
        language,
        provider: 'system',
        modelUsed: null,
        claims: [],
        citations: [],
        contraryNotes: [],
        gaps: ['GEMINI_API_KEY missing — live Gemini reasoning unavailable.'],
        verificationSummary: { verifiedCount: 0, omittedCount: 0, retriedOnce: false, sourceCount: 0, providerError: 'GEMINI_API_KEY is not configured.' },
      });
      res.json({ conversation: conv, message: saved, modelUnavailable: true });
      return;
    }

    try {
      const evidenceById = new Map(evidence.map((e) => [e.id, e]));

      const verifyDraft = (draft: Awaited<ReturnType<typeof generateLegalDraft>>) => {
        const verifiedCitations: CitationRef[] = [];
        const verifiedClaims: StructuredClaim[] = [];
        const omittedReasons: string[] = [];

        for (const c of draft.claims) {
          const ev = evidenceById.get(c.evidenceId);
          if (!ev) {
            omittedReasons.push(`Omitted claim referencing unknown or unauthorized evidence ID.`);
            continue;
          }
          // Re-verify live permission and active version on server
          const liveDoc = localStore.getDocument(ev.documentId, user.id);
          if (!liveDoc || liveDoc.currentVersion !== ev.versionNumber || !liveDoc.isApproved) {
            omittedReasons.push(`Omitted claim from deleted, unapproved, or outdated document version.`);
            continue;
          }
          const quoteOk = verifyQuoteExistsInSource(c.quote, `${ev.content}\n${ev.rawExcerpt}`);
          if (!quoteOk) {
            omittedReasons.push(`Omitted claim because quote could not be matched verbatim in "${liveDoc.title}" (p. ${ev.pageNumber}).`);
            continue;
          }
          const citId = `cit-${verifiedCitations.length + 1}`;
          verifiedCitations.push({
            id: citId,
            evidenceId: ev.id,
            documentId: ev.documentId,
            documentTitle: liveDoc.title,
            docType: liveDoc.docType,
            versionNumber: liveDoc.currentVersion,
            pageNumber: ev.pageNumber,
            clauseLabel: ev.clauseLabel,
            quote: c.quote.trim(),
            verified: true,
            precision: ev.startTimestampSec !== undefined ? 'timestamp' : ev.sourceUrl ? 'web_snapshot' : ev.bbox ? 'region_estimate' : 'exact_text',
            bbox: ev.bbox || null,
            startTimestampSec: ev.startTimestampSec,
            endTimestampSec: ev.endTimestampSec,
            sourceUrl: ev.sourceUrl,
          });
          verifiedClaims.push({
            claim: c.claim,
            category: c.category,
            citationIds: [citId],
            uncertainty: c.uncertainty,
          });
        }

        return { verifiedCitations, verifiedClaims, omittedReasons };
      };

      let draft = await generateLegalDraft({
        model: settings.selectedModel || DEFAULT_GEMINI_MODEL,
        question,
        language,
        researchMode,
        history: priorHistory,
        evidence,
      });

      let check = verifyDraft(draft);
      let retriedOnce = false;

      // Retry once strictly if Gemini returned claims with invalid evidence IDs or non-verbatim quotes
      if (check.omittedReasons.length > 0 && evidence.length > 0) {
        retriedOnce = true;
        draft = await generateLegalDraft({
          model: settings.selectedModel || DEFAULT_GEMINI_MODEL,
          question,
          language,
          researchMode,
          history: priorHistory,
          evidence,
          strictRetryNote: `CORRECTION REQUIRED: Your previous draft failed quote verification (${check.omittedReasons.slice(0, 3).join('; ')}). Copy every \`quote\` character-for-character from the exact \`id=...\` passage provided and drop any claim not directly supported.`,
        });
        check = verifyDraft(draft);
      }

      const assembledSections: string[] = [];
      if (draft.greeting) assembledSections.push(draft.greeting.trim());
      if (draft.directAnswer) assembledSections.push(draft.directAnswer.trim());
      if (draft.bodyMarkdown) assembledSections.push(draft.bodyMarkdown.trim());

      const allGaps = [
        ...draft.gapsAndUncertainties,
        ...(check.omittedReasons.length > 0
          ? [`${check.omittedReasons.length} claim(s) were omitted after server quote verification because they lacked an exact verbatim match in approved sources.`]
          : []),
      ];

      const saved = localStore.appendMessage(conv.id, user.id, {
        conversationId: conv.id,
        caseId,
        role: 'assistant',
        content: assembledSections.join('\n\n') || 'I reviewed the selected documents and could not verify any supported claims for that question.',
        language,
        provider: 'gemini',
        modelUsed: settings.selectedModel || DEFAULT_GEMINI_MODEL,
        claims: check.verifiedClaims,
        citations: check.verifiedCitations,
        contraryNotes: draft.contraryEvidence,
        gaps: allGaps,
        verificationSummary: {
          verifiedCount: check.verifiedClaims.length,
          omittedCount: check.omittedReasons.length,
          retriedOnce,
          sourceCount: new Set(check.verifiedCitations.map((c) => c.documentId)).size,
        },
      });

      res.json({
        conversation: conv,
        message: saved,
        suggestedFollowUps: draft.suggestedFollowUps.length > 0 ? draft.suggestedFollowUps : localStore.findSuggestedQuestions(caseId, user.id, conv.selectedDocumentIds),
      });
    } catch (err) {
      const msg = explainGeminiError(err);
      const saved = localStore.appendMessage(conv.id, user.id, {
        conversationId: conv.id,
        caseId,
        role: 'assistant',
        content: `**Gemini could not complete this request.**\n\n${msg}\n\nYou can retry, switch models in **Settings**, or click **Run Local Search** to inspect matching passages directly.`,
        language,
        provider: 'system',
        modelUsed: settings.selectedModel,
        claims: [],
        citations: [],
        contraryNotes: [],
        gaps: [msg],
        verificationSummary: { verifiedCount: 0, omittedCount: 0, retriedOnce: false, sourceCount: 0, providerError: msg },
      });
      res.status(200).json({ conversation: conv, message: saved, modelUnavailable: true });
    }
  });

  // -------------------------------------------------------------------------
  // Saved Answers, Templates, Reports & Exports (PDF + DOCX)
  // -------------------------------------------------------------------------
  app.get('/api/cases/:caseId/saved-answers', requireAuth, (req: AuthedRequest, res) => {
    res.json({ savedAnswers: localStore.listSavedAnswers(String(req.params.caseId), req.user!.id) });
  });

  app.post('/api/cases/:caseId/saved-answers', requireAuth, (req: AuthedRequest, res) => {
    try {
      const caseId = String(req.params.caseId);
      const citations = Array.isArray(req.body?.citations) ? localStore.filterValidCitations(req.body.citations, req.user!.id) : [];
      const item = localStore.saveAnswer(req.user!.id, {
        caseId,
        messageId: typeof req.body?.messageId === 'string' ? req.body.messageId : null,
        title: String(req.body?.title || 'Saved Legal Finding').slice(0, 140),
        question: String(req.body?.question || '').slice(0, 500),
        answerMarkdown: String(req.body?.answerMarkdown || '').slice(0, 40000),
        citations,
        tags: Array.isArray(req.body?.tags) ? req.body.tags.slice(0, 10) : [],
      });
      res.status(201).json({ savedAnswer: item });
    } catch (err) {
      handleError(res, err, 400);
    }
  });

  app.delete('/api/saved-answers/:id', requireAuth, (req: AuthedRequest, res) => {
    res.json({ ok: localStore.deleteSavedAnswer(String(req.params.id), req.user!.id) });
  });

  app.get('/api/templates', requireAuth, (req: AuthedRequest, res) => {
    res.json({ templates: localStore.listTemplates(req.user!.id) });
  });

  app.post('/api/templates', requireAuth, (req: AuthedRequest, res) => {
    const schema = z.object({
      name: z.string().min(2).max(100),
      category: z.string().max(40).default('agreement_review'),
      promptTemplate: z.string().min(10).max(2000),
      description: z.string().max(300).default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Complete all template fields.' });
      return;
    }
    res.status(201).json({ template: localStore.createTemplate(req.user!.id, parsed.data) });
  });

  app.delete('/api/templates/:id', requireAuth, (req: AuthedRequest, res) => {
    res.json({ ok: localStore.deleteTemplate(String(req.params.id), req.user!.id) });
  });

  app.get('/api/cases/:caseId/reports', requireAuth, (req: AuthedRequest, res) => {
    res.json({ reports: localStore.listReports(String(req.params.caseId), req.user!.id) });
  });

  app.post('/api/cases/:caseId/reports/export', requireAuth, async (req: AuthedRequest, res) => {
    const caseId = String(req.params.caseId);
    if (!localStore.isMember(caseId, req.user!.id)) {
      res.status(403).json({ error: 'Access denied to this case.' });
      return;
    }
    const format = req.body?.format === 'docx' ? 'docx' : 'pdf';
    const title = String(req.body?.title || 'Caseleaf Research Memorandum').slice(0, 140);
    const contentMarkdown = String(req.body?.contentMarkdown || '').slice(0, 80000);
    const rawCitations: CitationRef[] = Array.isArray(req.body?.citations) ? req.body.citations : [];
    const safeCitations = localStore.filterValidCitations(rawCitations, req.user!.id);
    const caseObj = localStore.listCasesForUser(req.user!.id).find((c) => c.id === caseId);

    try {
      const report = localStore.createReport(req.user!.id, {
        caseId,
        title,
        reportType: String(req.body?.reportType || 'research_memo'),
        contentMarkdown,
        citations: safeCitations,
        exportFormat: format,
      });

      if (format === 'docx') {
        const buf = await buildDocxExport({
          title,
          caseTitle: caseObj?.title || 'Case Matter',
          contentMarkdown,
          citations: safeCitations,
        });
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
        res.setHeader('Content-Disposition', `attachment; filename="${sanitizeFilename(title)}.docx"`);
        res.setHeader('X-Report-Id', report.id);
        res.send(buf);
      } else {
        const buf = await buildPdfExport({
          title,
          caseTitle: caseObj?.title || 'Case Matter',
          contentMarkdown,
          citations: safeCitations,
        });
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${sanitizeFilename(title)}.pdf"`);
        res.setHeader('X-Report-Id', report.id);
        res.send(buf);
      }
    } catch (err) {
      handleError(res, err, 500);
    }
  });

  // Clean JSON 404 and body-parser error handling for all /api/* routes
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (req.path.startsWith('/api/')) {
      const status = (err as { status?: number })?.status || 400;
      console.error(`API error on ${req.method} ${req.path} (${status})`);
      res.status(status).json({ error: safeErrorMessage(err, 'Invalid request payload.') });
      return;
    }
    next(err);
  });

  // -------------------------------------------------------------------------
  // Vite Dev Middleware or Production Static Bundle
  // -------------------------------------------------------------------------
  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (req, res) => {
        if (req.path.startsWith('/api/')) {
          res.status(404).json({ error: 'API route not found.' });
          return;
        }
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Caseleaf AI listening on http://localhost:${PORT} (${isSupabaseConfigured() ? 'Supabase' : 'Local Preview'})`);
  });
}

void startServer();
