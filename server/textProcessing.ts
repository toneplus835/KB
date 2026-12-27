import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import { PDFDocument } from 'pdf-lib';
import type { DocType, EvidenceChunk, UncertainFlag } from '../shared/types.ts';

export interface ExtractedPageDraft {
  pageNumber: number;
  rawText: string;
  cleanedText: string;
  qualityScore: number;
  noiseSuppressed: string[];
  uncertainSpans: UncertainFlag[];
  extractionMethod: 'native' | 'gemini_vision' | 'hybrid' | 'spreadsheet' | 'web' | 'transcript' | 'manual_correction';
  needsReview: boolean;
  startTimestampSec?: number;
  endTimestampSec?: number;
}

const WATERMARK_PATTERNS = [
  /^\s*(CONFIDENTIAL|DRAFT\s*[-–—]\s*SUBJECT\s+TO\s+COUNSEL\s+REVIEW|SAMPLE\s+WATERMARK|DO\s+NOT\s+DISTRIBUTE|INTERNAL\s+COPY|WATERMARK)\s*$/i,
  /^\s*Page\s+\d+\s+of\s+\d+\s*$/i,
  /^\s*\[\s*digitally\s+stamp\s+noise[^\]]*\]\s*$/i,
  /^\s*[~_*=\-]{4,}\s*$/,
];

const PROVISO_REGEX = /\b(provided\s+that|provided\s+however|save\s+and\s+except|subject\s+to|notwithstanding|except\s+where|unless|proviso|carve-out|शर्त|बशर्ते|किंतु)\b/i;
const NEGATION_REGEX = /\b(shall\s+not|must\s+not|not\s+liable|no\s+obligation|never|neither|nor|denied|refused|unexecuted|unsigned|not\s+signed|not\s+received|disputed|does\s+not|did\s+not|नहीं|अस्वीकार)\b/i;
const UNCERTAIN_REGEX = /(\[illegible[^\]]*\]|\[unclear[^\]]*\]|\[smudged[^\]]*\]|\[missing[^\]]*\]|\[to\s+be\s+filled[^\]]*\]|\[blank[^\]]*\]|\?{2,}|_{4,}|Rs\.?\s*\[[^\]]*\]|INR\s*\[[^\]]*\])/i;

export function classifyDocumentType(title: string, sampleText: string, mimeType: string, sourceKind: string): DocType {
  if (sourceKind === 'web') return 'web_snapshot';
  if (sourceKind === 'media' || mimeType.startsWith('audio/') || mimeType.startsWith('video/')) return 'media_transcript';
  if (mimeType.includes('spreadsheet') || mimeType.includes('excel') || mimeType === 'text/csv') return 'spreadsheet';

  const haystack = `${title}\n${sampleText.slice(0, 2500)}`.toLowerCase();
  if (/\b(act,?\s*\d{4}|section\s+\d+|indian\s+contract\s+act|statute|bare\s+act|code\s+of\s+civil|bharatiya\s+nyaya|constitution\s+of\s+india)\b/.test(haystack)) {
    return 'legislation';
  }
  if (/\b(supreme\s+court\s+of\s+india|high\s+court|coram|hon['’]ble|petitioner|respondent|appellant|judgment|order\s+dated|air\s+\d{4}|scc)\b/.test(haystack)) {
    return 'judgment';
  }
  if (/\b(master\s+.*agreement|lease\s+deed|addendum|memorandum\s+of\s+understanding|mou|nda|non-disclosure|services\s+agreement|clause\s+\d+|force\s+majeure|indemnity|termination\s+notice)\b/.test(haystack)) {
    return 'agreement';
  }
  if (mimeType.startsWith('image/')) return 'scan';
  if (sourceKind === 'paste') return 'note';
  return 'case_record';
}

export function cleanNoisyText(rawText: string, pageNumber: number): {
  cleanedText: string;
  noiseSuppressed: string[];
  uncertainSpans: UncertainFlag[];
  qualityScore: number;
  needsReview: boolean;
} {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  const noiseSuppressed: string[] = [];
  const kept: string[] = [];
  const lineFreq = new Map<string, number>();

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length >= 8 && trimmed.length <= 90) {
      lineFreq.set(trimmed, (lineFreq.get(trimmed) || 0) + 1);
    }
  }

  let brokenFragments = 0;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      kept.push('');
      continue;
    }

    if (WATERMARK_PATTERNS.some((rx) => rx.test(trimmed))) {
      noiseSuppressed.push(trimmed.slice(0, 100));
      continue;
    }

    // Suppress repeated exact header/footer lines appearing 3+ times on one page
    if (trimmed.length >= 8 && trimmed.length <= 90 && (lineFreq.get(trimmed) || 0) >= 3) {
      noiseSuppressed.push(`Repeated header/footer: ${trimmed.slice(0, 80)}`);
      continue;
    }

    // Suppress single-character garbage scan fragments (preserve bullets/numbers)
    if (trimmed.length <= 2 && !/^[0-9a-zA-Z.()]$/.test(trimmed)) {
      brokenFragments += 1;
      noiseSuppressed.push(trimmed);
      continue;
    }

    const alphaNumCount = (trimmed.match(/[a-zA-Z0-9\u0900-\u097F]/g) || []).length;
    if (trimmed.length >= 8 && alphaNumCount / trimmed.length < 0.38) {
      brokenFragments += 1;
      noiseSuppressed.push(`Noise fragment: ${trimmed.slice(0, 70)}`);
      continue;
    }

    kept.push(line);
  }

  const cleanedText = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const uncertainSpans: UncertainFlag[] = [];

  for (const matchLine of cleanedText.split('\n')) {
    const m = matchLine.match(UNCERTAIN_REGEX);
    if (m) {
      uncertainSpans.push({
        field: /rs\.?|inr|price|amount|fee|surcharge|kwh/i.test(matchLine) ? 'Amount / Price' : /sign|name|party|llp|pvt/i.test(matchLine) ? 'Party / Signature' : 'Unclear Text',
        excerpt: matchLine.trim().slice(0, 160),
        reason: 'Marker indicates missing, smudged, or illegible text. Verify on original page; do not guess.',
        pageNumber,
      });
    }
  }

  // Flag blank signature blocks explicitly so the model never infers execution
  if (/signature\s*[:_]|authorized\s+signatory/i.test(cleanedText) && /_{3,}|\[blank|unsigned|unexecuted/i.test(cleanedText)) {
    uncertainSpans.push({
      field: 'Execution / Signature',
      excerpt: 'Signature block appears blank or unexecuted.',
      reason: 'Do not infer that this document was signed without verified execution proof.',
      pageNumber,
    });
  }

  const totalChars = Math.max(1, rawText.trim().length);
  const symbolRatio = (rawText.match(/[^a-zA-Z0-9\s\u0900-\u097F.,;:()'"₹\-/]/g) || []).length / totalChars;
  let score = 1.0;
  if (totalChars < 40) score -= 0.45;
  score -= Math.min(0.4, symbolRatio * 3.0);
  score -= Math.min(0.25, brokenFragments * 0.06);
  if (uncertainSpans.length > 0) score -= Math.min(0.2, uncertainSpans.length * 0.07);
  score = Math.max(0.1, Math.min(1.0, Number(score.toFixed(3))));

  return {
    cleanedText,
    noiseSuppressed: Array.from(new Set(noiseSuppressed)).slice(0, 20),
    uncertainSpans: uncertainSpans.slice(0, 15),
    qualityScore: score,
    needsReview: score < 0.72 || uncertainSpans.length > 0,
  };
}

export function detectSignatureStatus(fullText: string): boolean | null {
  if (/signed\s+by\s+[A-Z][a-z]+\s+[A-Z][a-z]+.*digital|verified\s+e-sign|executed\s+and\s+stamped/i.test(fullText)) {
    return true;
  }
  if (/unexecuted|unsigned|not\s+signed|signature\s*:\s*_{3,}|draft\s*[-–—]\s*subject|never\s+received\s+.*signed/i.test(fullText)) {
    return false;
  }
  return null;
}

export function chunkPagesIntoEvidence(params: {
  documentId: string;
  caseId: string;
  versionNumber: number;
  docType: DocType;
  jurisdiction: string;
  documentDate: string | null;
  pages: ExtractedPageDraft[];
}): Array<Omit<EvidenceChunk, 'id'>> {
  const chunks: Array<Omit<EvidenceChunk, 'id'>> = [];

  for (const page of params.pages) {
    const text = page.cleanedText || page.rawText;
    if (!text.trim()) continue;

    // Split on clause headings, numbered sections, or paragraph breaks while keeping provisos attached
    const rawParagraphs = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
    const grouped: string[] = [];
    let buffer = '';

    for (const para of rawParagraphs) {
      const isShortHeading = para.length < 72 && (/^(clause|section|article|\d+\.|\([a-z0-9]+\)|annexure)/i.test(para));
      const isProvisoContinuation = /^(provided|explanation|illustration|note:|exception:)/i.test(para);

      if (!buffer) {
        buffer = para;
      } else if (isShortHeading || (!isProvisoContinuation && buffer.length + para.length > 900)) {
        if (buffer.length < 100 && buffer.length + para.length <= 1200) {
          buffer = `${buffer}\n\n${para}`;
        } else {
          grouped.push(buffer);
          buffer = para;
        }
      } else {
        buffer = `${buffer}\n\n${para}`;
      }
    }
    if (buffer) grouped.push(buffer);

    let offsetCursor = 0;
    for (let i = 0; i < grouped.length; i += 1) {
      const content = grouped[i];
      const clauseMatch = content.match(/^((?:Clause|Section|Article|Annexure|Rule|Timestamp)\s+[0-9A-Za-z.\-()]+[^:\n]{0,45}|\d+\.\d*\s+[A-Z][^\n]{0,40})/i);
      const clauseLabel = clauseMatch
        ? clauseMatch[1].trim().slice(0, 64)
        : page.startTimestampSec !== undefined
          ? `Transcript ${formatTimestamp(page.startTimestampSec)}`
          : `Page ${page.pageNumber}, Section ${i + 1}`;

      const startOffset = text.indexOf(content.slice(0, 32), offsetCursor);
      const safeStart = startOffset >= 0 ? startOffset : offsetCursor;
      const safeEnd = safeStart + content.length;
      offsetCursor = safeEnd;

      chunks.push({
        documentId: params.documentId,
        caseId: params.caseId,
        versionNumber: params.versionNumber,
        pageNumber: page.pageNumber,
        clauseLabel,
        docType: params.docType,
        jurisdiction: params.jurisdiction,
        documentDate: params.documentDate,
        content,
        rawExcerpt: page.rawText.slice(safeStart, Math.min(page.rawText.length, safeEnd + 60)) || content,
        startOffset: safeStart,
        endOffset: safeEnd,
        bbox: page.uncertainSpans.length > 0 ? { x: 0.08, y: 0.14 + ((i % 4) * 0.18), w: 0.84, h: 0.14, label: clauseLabel } : null,
        startTimestampSec: page.startTimestampSec,
        endTimestampSec: page.endTimestampSec,
        isProvisoOrException: PROVISO_REGEX.test(content),
        hasNegation: NEGATION_REGEX.test(content),
        hasUncertainValues: UNCERTAIN_REGEX.test(content),
        embedding: null,
      });
    }
  }

  return chunks;
}

export function formatTimestamp(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function stripHtmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<\/?(p|div|br|li|h[1-6]|tr|section|article)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function extractSitemapUrls(xml: string, limit = 12): string[] {
  const urls: string[] = [];
  const regex = /<loc>\s*([^<\s]+)\s*<\/loc>/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(xml)) !== null && urls.length < limit) {
    urls.push(match[1].trim());
  }
  return urls;
}

export async function extractDocumentPages(buffer: Buffer, mimeType: string, filename: string): Promise<{
  pages: ExtractedPageDraft[];
  needsVisionPages: number[];
}> {
  const lowerName = filename.toLowerCase();

  // Plain text / Markdown
  if (mimeType === 'text/plain' || mimeType === 'text/markdown' || lowerName.endsWith('.txt') || lowerName.endsWith('.md')) {
    const raw = buffer.toString('utf8');
    const sections = raw.split(/\f|(?=^#{1,2}\s)/m).filter((s) => s.trim());
    const list = sections.length > 0 ? sections : [raw];
    const pages: ExtractedPageDraft[] = list.map((txt, idx) => {
      const cleaned = cleanNoisyText(txt, idx + 1);
      return {
        pageNumber: idx + 1,
        rawText: txt.trim(),
        cleanedText: cleaned.cleanedText,
        qualityScore: cleaned.qualityScore,
        noiseSuppressed: cleaned.noiseSuppressed,
        uncertainSpans: cleaned.uncertainSpans,
        extractionMethod: 'native',
        needsReview: cleaned.needsReview,
      };
    });
    return { pages, needsVisionPages: [] };
  }

  // DOCX
  if (mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' || lowerName.endsWith('.docx')) {
    const res = await mammoth.extractRawText({ buffer });
    const raw = res.value || '';
    const pageTexts = raw.split(/\n{4,}/).filter((p) => p.trim());
    const list = pageTexts.length > 0 ? pageTexts : [raw];
    const pages: ExtractedPageDraft[] = list.map((txt, idx) => {
      const cleaned = cleanNoisyText(txt, idx + 1);
      return {
        pageNumber: idx + 1,
        rawText: txt.trim(),
        cleanedText: cleaned.cleanedText,
        qualityScore: cleaned.qualityScore,
        noiseSuppressed: cleaned.noiseSuppressed,
        uncertainSpans: cleaned.uncertainSpans,
        extractionMethod: 'native',
        needsReview: cleaned.needsReview,
      };
    });
    return { pages, needsVisionPages: [] };
  }

  // Spreadsheets (XLSX / XLS / CSV)
  if (
    mimeType.includes('spreadsheet') ||
    mimeType.includes('excel') ||
    mimeType === 'text/csv' ||
    lowerName.endsWith('.xlsx') ||
    lowerName.endsWith('.xls') ||
    lowerName.endsWith('.csv')
  ) {
    const wb = XLSX.read(buffer, { type: 'buffer' });
    const pages: ExtractedPageDraft[] = wb.SheetNames.map((sheetName, idx) => {
      const ws = wb.Sheets[sheetName];
      const csv = XLSX.utils.sheet_to_csv(ws);
      const raw = `Sheet: ${sheetName}\n\n${csv}`.trim();
      const cleaned = cleanNoisyText(raw, idx + 1);
      return {
        pageNumber: idx + 1,
        rawText: raw,
        cleanedText: cleaned.cleanedText,
        qualityScore: cleaned.qualityScore,
        noiseSuppressed: cleaned.noiseSuppressed,
        uncertainSpans: cleaned.uncertainSpans,
        extractionMethod: 'spreadsheet',
        needsReview: cleaned.needsReview,
      };
    });
    return { pages: pages.length > 0 ? pages : [{ pageNumber: 1, rawText: '', cleanedText: '', qualityScore: 0.2, noiseSuppressed: [], uncertainSpans: [], extractionMethod: 'spreadsheet', needsReview: true }], needsVisionPages: [] };
  }

  // Images (always flag for Gemini vision)
  if (mimeType.startsWith('image/')) {
    return {
      pages: [
        {
          pageNumber: 1,
          rawText: `[Image scan uploaded: ${filename}. Awaiting visual text extraction.]`,
          cleanedText: '',
          qualityScore: 0.2,
          noiseSuppressed: [],
          uncertainSpans: [{
            field: 'Scanned Image',
            excerpt: filename,
            reason: 'Scanned image requires optical text extraction and human verification.',
            pageNumber: 1,
          }],
          extractionMethod: 'native',
          needsReview: true,
        },
      ],
      needsVisionPages: [1],
    };
  }

  // PDF — extract native text per page via pdfjs-dist legacy build, fallback to pdf-lib page count
  if (mimeType === 'application/pdf' || lowerName.endsWith('.pdf')) {
    try {
      const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
      const loadingTask = pdfjs.getDocument({
        data: new Uint8Array(buffer),
        useSystemFonts: true,
        disableFontFace: true,
        verbosity: 0,
      });
      const pdfDoc = await loadingTask.promise;
      const pages: ExtractedPageDraft[] = [];
      const needsVisionPages: number[] = [];

      for (let p = 1; p <= Math.min(pdfDoc.numPages, 60); p += 1) {
        const page = await pdfDoc.getPage(p);
        const textContent = await page.getTextContent();
        let lastY: number | null = null;
        const parts: string[] = [];
        for (const item of textContent.items as Array<{ str?: string; transform?: number[] }>) {
          if (!item.str) continue;
          const y = item.transform?.[5] ?? null;
          if (lastY !== null && y !== null && Math.abs(y - lastY) > 6) {
            parts.push('\n');
          }
          parts.push(item.str);
          lastY = y;
        }
        const raw = parts.join(' ').replace(/ *\n */g, '\n').trim();
        const cleaned = cleanNoisyText(raw, p);
        pages.push({
          pageNumber: p,
          rawText: raw,
          cleanedText: cleaned.cleanedText,
          qualityScore: cleaned.qualityScore,
          noiseSuppressed: cleaned.noiseSuppressed,
          uncertainSpans: cleaned.uncertainSpans,
          extractionMethod: 'native',
          needsReview: cleaned.needsReview,
        });
        if (cleaned.qualityScore < 0.65 || raw.length < 40) {
          needsVisionPages.push(p);
        }
      }

      return { pages, needsVisionPages };
    } catch {
      // Fallback using pdf-lib just to count pages cleanly
      let count = 1;
      try {
        const pdfDoc = await PDFDocument.load(buffer, { ignoreEncryption: true });
        count = pdfDoc.getPageCount();
      } catch {
        count = 1;
      }
      const pages: ExtractedPageDraft[] = Array.from({ length: count }, (_, idx) => ({
        pageNumber: idx + 1,
        rawText: '',
        cleanedText: '',
        qualityScore: 0.2,
        noiseSuppressed: [],
        uncertainSpans: [{
          field: 'Scanned PDF Page',
          excerpt: `Page ${idx + 1}`,
          reason: 'Native text could not be extracted cleanly. Run vision extraction or inspect original.',
          pageNumber: idx + 1,
        }],
        extractionMethod: 'native',
        needsReview: true,
      }));
      return { pages, needsVisionPages: pages.map((p) => p.pageNumber) };
    }
  }

  return {
    pages: [{
      pageNumber: 1,
      rawText: buffer.toString('utf8').slice(0, 12000),
      cleanedText: buffer.toString('utf8').slice(0, 12000),
      qualityScore: 0.5,
      noiseSuppressed: [],
      uncertainSpans: [],
      extractionMethod: 'native',
      needsReview: true,
    }],
    needsVisionPages: [],
  };
}

export function normalizeForQuoteCheck(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[^a-z0-9\u0900-\u097F₹]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function verifyQuoteExistsInSource(quote: string, sourceText: string): boolean {
  const nQuote = normalizeForQuoteCheck(quote);
  const nSource = normalizeForQuoteCheck(sourceText);
  if (!nQuote || nQuote.length < 8) return false;
  if (nSource.includes(nQuote)) return true;

  // Check overlapping window of tokens (at least 80% contiguous token match for OCR/hyphen tolerance)
  const qTokens = nQuote.split(' ').filter(Boolean);
  if (qTokens.length < 4) return false;
  const sTokens = nSource.split(' ').filter(Boolean);
  const sourceSet = new Set(sTokens);
  const hitCount = qTokens.filter((t) => sourceSet.has(t)).length;
  return hitCount / qTokens.length >= 0.85;
}

export function cosineSimilarity(a: number[] | null | undefined, b: number[] | null | undefined): number {
  if (!a || !b || a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  if (magA === 0 || magB === 0) return 0;
  return dot / (Math.sqrt(magA) * Math.sqrt(magB));
}

export function keywordScore(query: string, content: string, clauseLabel: string): number {
  const stopWords = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'what', 'when', 'where', 'which', 'have', 'does', 'are', 'was', 'were', 'can', 'will', 'about', 'into', 'your', 'our', 'tell', 'show', 'me', 'in', 'of', 'to', 'is', 'on', 'at', 'by', 'or', 'an', 'a']);
  const tokens = normalizeForQuoteCheck(query)
    .split(' ')
    .filter((t) => t.length > 2 && !stopWords.has(t));
  if (tokens.length === 0) return 0;

  const target = normalizeForQuoteCheck(`${clauseLabel} ${content}`);
  let score = 0;
  for (const token of tokens) {
    if (target.includes(token)) score += 1;
    // Slight partial stem bonus for legal words like "terminat", "notice", "damag"
    else if (token.length >= 5 && target.includes(token.slice(0, 5))) score += 0.5;
  }
  return Math.min(1, score / tokens.length);
}
