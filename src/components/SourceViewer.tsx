import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  History,
  Save,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { apiFetch, formatDateShort, formatTimeSec, getInMemoryToken } from '../lib/api';
import type { CitationRef, DocumentPage, DocumentRecord, DocumentVersion } from '../../shared/types';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface SourceViewerProps {
  documentId: string | null;
  activeCitation: CitationRef | null;
  onClose: () => void;
  onDocumentUpdated?: () => void;
}

interface DocDetailResponse {
  document: DocumentRecord;
  pages: DocumentPage[];
  versions: DocumentVersion[];
  downloadUrl: string;
  expiresInSeconds: number;
}

type ViewerTab = 'original' | 'cleaned' | 'raw' | 'versions';

function highlightMatchingSnippet(fullText: string, quote?: string | null): React.ReactNode {
  if (!quote || quote.trim().length < 6) return fullText;
  const cleanQuote = quote.trim().slice(0, 140);
  const idx = fullText.toLowerCase().indexOf(cleanQuote.toLowerCase());
  if (idx === -1) {
    // Try matching first 4 words
    const words = cleanQuote.split(/\s+/).slice(0, 4).join(' ');
    const wIdx = words.length >= 8 ? fullText.toLowerCase().indexOf(words.toLowerCase()) : -1;
    if (wIdx === -1) return fullText;
    return (
      <>
        {fullText.slice(0, wIdx)}
        <mark className="citation-highlight">{fullText.slice(wIdx, Math.min(fullText.length, wIdx + cleanQuote.length))}</mark>
        {fullText.slice(Math.min(fullText.length, wIdx + cleanQuote.length))}
      </>
    );
  }
  return (
    <>
      {fullText.slice(0, idx)}
      <mark className="citation-highlight">{fullText.slice(idx, idx + cleanQuote.length)}</mark>
      {fullText.slice(idx + cleanQuote.length)}
    </>
  );
}

export const SourceViewer: React.FC<SourceViewerProps> = ({
  documentId,
  activeCitation,
  onClose,
  onDocumentUpdated,
}) => {
  const [detail, setDetail] = useState<DocDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<ViewerTab>('original');
  const [pageNumber, setPageNumber] = useState(1);
  const [scale, setScale] = useState(1.1);
  const [pdfError, setPdfError] = useState('');
  const [pdfTotalPages, setPdfTotalPages] = useState(0);
  const [pdfHighlights, setPdfHighlights] = useState<Array<{ x: number; y: number; w: number; h: number }>>([]);
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState('');

  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!documentId) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    setPdfError('');
    setEditing(false);
    setSaveNotice('');

    apiFetch<DocDetailResponse>(`/api/documents/${encodeURIComponent(documentId)}/detail`)
      .then((res) => {
        if (cancelled) return;
        setDetail(res);
        const targetPage = activeCitation && activeCitation.documentId === documentId ? activeCitation.pageNumber : 1;
        setPageNumber(Math.min(Math.max(1, targetPage), Math.max(1, res.pages.length || 1)));
        if (res.document.mimeType === 'application/pdf') {
          setTab('original');
        } else {
          setTab('cleaned');
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load source.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [documentId, activeCitation]);

  // Render PDF page with PDF.js and compute text-item highlight rectangles
  useEffect(() => {
    if (!detail || tab !== 'original' || detail.document.mimeType !== 'application/pdf') return;
    let cancelled = false;
    let renderTask: { cancel?: () => void } | null = null;

    const renderPdf = async () => {
      try {
        setPdfError('');
        setPdfHighlights([]);
        const token = getInMemoryToken();
        const headers: Record<string, string> = { 'X-Requested-With': 'Caseleaf' };
        if (token) headers.Authorization = `Bearer ${token}`;

        const resp = await fetch(detail.downloadUrl, { credentials: 'include', headers });
        if (!resp.ok) throw new Error('Original PDF stream unavailable or link expired.');
        const data = await resp.arrayBuffer();

        const pdf = await pdfjsLib.getDocument({ data }).promise;
        if (cancelled) return;
        setPdfTotalPages(pdf.numPages);

        const safePage = Math.min(Math.max(1, pageNumber), pdf.numPages);
        const page = await pdf.getPage(safePage);
        const viewport = page.getViewport({ scale });
        const canvas = canvasRef.current;
        if (!canvas || cancelled) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        canvas.width = viewport.width;
        canvas.height = viewport.height;

        renderTask = page.render({ canvasContext: ctx, viewport, canvas } as Parameters<typeof page.render>[0]);
        await (renderTask as unknown as { promise: Promise<void> }).promise;

        // Compute text match highlight coordinates for active citation quote
        if (activeCitation && activeCitation.documentId === detail.document.id && activeCitation.pageNumber === safePage) {
          const textContent = await page.getTextContent();
          const quoteWords = activeCitation.quote
            .toLowerCase()
            .replace(/[^a-z0-9\s]/g, ' ')
            .split(/\s+/)
            .filter((w) => w.length > 3)
            .slice(0, 8);

          const hits: Array<{ x: number; y: number; w: number; h: number }> = [];
          if (quoteWords.length > 0) {
            for (const item of textContent.items as Array<{ str?: string; transform?: number[]; width?: number; height?: number }>) {
              if (!item.str || !item.transform) continue;
              const lower = item.str.toLowerCase();
              const matched = quoteWords.filter((w) => lower.includes(w)).length;
              if (matched >= 1 && item.str.trim().length > 3) {
                const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
                const h = Math.max(12, Math.abs(tx[3] || 12) + 4);
                const x = (tx[4] / viewport.width) * 100;
                const y = ((tx[5] - h + 3) / viewport.height) * 100;
                const w = Math.min(92 - x, Math.max(8, ((item.width || 40) * scale / viewport.width) * 100));
                if (x >= 0 && y >= 0 && y <= 98) {
                  hits.push({ x, y, w, h: (h / viewport.height) * 100 });
                }
              }
            }
          }
          if (!cancelled) setPdfHighlights(hits.slice(0, 14));
        }
      } catch (err) {
        if (!cancelled) {
          setPdfError(err instanceof Error ? err.message : 'PDF preview could not render on this device.');
        }
      }
    };

    void renderPdf();
    return () => {
      cancelled = true;
      renderTask?.cancel?.();
    };
  }, [detail, tab, pageNumber, scale, activeCitation]);

  if (!documentId) {
    return (
      <aside className="flex h-full flex-col border-l border-[#DFE4DD] bg-white">
        <div className="flex items-center justify-between border-b border-[#DFE4DD] px-4 py-3">
          <span className="text-[13px] font-semibold text-[#13261C]">Source Viewer</span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close source viewer"
            className="rounded-md p-1.5 text-[#4A5951] hover:bg-[#F2F4F1] hover:text-[#13261C] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
          <FileText className="h-8 w-8 text-[#9FA99C] mb-3" />
          <p className="text-[14px] font-medium text-[#13261C]">Select a citation or document</p>
          <p className="mt-1.5 text-[13px] leading-relaxed text-[#66756D]">
            Click any numbered citation in chat or open a file from the Knowledge Base to inspect the original page, highlighted passage, OCR warnings, and version history.
          </p>
        </div>
      </aside>
    );
  }

  const currentPage = detail?.pages.find((p) => p.pageNumber === pageNumber) || detail?.pages[0];
  const isPdf = detail?.document.mimeType === 'application/pdf';
  const totalPages = isPdf && pdfTotalPages > 0 ? pdfTotalPages : detail?.pages.length || 1;
  const activeQuote = activeCitation && activeCitation.documentId === detail?.document.id ? activeCitation.quote : null;

  const handleSaveCorrection = async () => {
    if (!detail || !currentPage) return;
    setSaving(true);
    setSaveNotice('');
    try {
      await apiFetch(`/api/documents/${encodeURIComponent(detail.document.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ pageNumber: currentPage.pageNumber, correctedText: editText }),
      });
      const refreshed = await apiFetch<DocDetailResponse>(`/api/documents/${encodeURIComponent(detail.document.id)}/detail`);
      setDetail(refreshed);
      setEditing(false);
      setSaveNotice('Saved correction and re-indexed this page.');
      onDocumentUpdated?.();
    } catch (err) {
      setSaveNotice(err instanceof Error ? err.message : 'Failed to save correction.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <aside className="flex h-full flex-col border-l border-[#DFE4DD] bg-white">
      {/* Header */}
      <div className="flex items-start justify-between gap-3 border-b border-[#DFE4DD] px-4 py-3">
        <div className="min-w-0">
          <h3 className="truncate font-serif text-[15px] font-semibold text-[#13261C]">
            {detail?.document.title || 'Loading source...'}
          </h3>
          {detail && (
            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11.5px] text-[#66756D] tabular-nums">
              <span>{detail.document.docType.replace('_', ' ')}</span>
              <span aria-hidden="true">·</span>
              <span>v{detail.document.currentVersion}</span>
              <span aria-hidden="true">·</span>
              <span>{formatDateShort(detail.document.documentDate)}</span>
              {detail.document.isSignedVerified === false && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#806730] font-medium">Unsigned / draft</span>
                </>
              )}
            </div>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {detail && (
            <a
              href={detail.downloadUrl}
              target="_blank"
              rel="noreferrer"
              title="Open original file (expiring 5-min link)"
              className="rounded-md p-1.5 text-[#4A5951] hover:bg-[#F2F4F1] hover:text-[#13261C]"
            >
              <Download className="h-4 w-4" />
            </a>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close source viewer"
            className="rounded-md p-1.5 text-[#4A5951] hover:bg-[#F2F4F1] hover:text-[#13261C] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Tabs */}
      {detail && (
        <div className="flex items-center gap-1 border-b border-[#DFE4DD] bg-[#F8F9F7] px-3 py-1.5 overflow-x-auto">
          {(
            [
              { id: 'original', label: isPdf ? 'PDF Page' : 'Original' },
              { id: 'cleaned', label: 'Cleaned Text' },
              { id: 'raw', label: 'Raw Extraction' },
              { id: 'versions', label: 'Versions' },
            ] as Array<{ id: ViewerTab; label: string }>
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`rounded-md px-2.5 py-1.5 text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                tab === t.id ? 'bg-white text-[#13261C] border border-[#DFE4DD]' : 'text-[#4A5951] hover:text-[#13261C]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}

      {/* Citation context banner */}
      {activeCitation && detail && activeCitation.documentId === detail.document.id && (
        <div className="border-b border-[#E7DEC3] bg-[#FBF8F1] px-4 py-2.5 text-[12px]">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[#806730] font-medium">
            <span>
              Highlighted reference · {activeCitation.clauseLabel} · p. {activeCitation.pageNumber}
            </span>
            <span className="font-mono text-[11px] tabular-nums">
              {activeCitation.precision === 'timestamp' && activeCitation.startTimestampSec !== undefined
                ? `${formatTimeSec(activeCitation.startTimestampSec)}–${formatTimeSec(activeCitation.endTimestampSec)}`
                : activeCitation.precision === 'region_estimate'
                  ? 'Region estimate'
                  : activeCitation.precision === 'page_only'
                    ? 'Page-level match only'
                    : activeCitation.precision === 'web_snapshot'
                      ? 'Web snapshot'
                      : 'Text match'}
            </span>
          </div>
          <p className="mt-1 line-clamp-2 text-[#4A422B]">“{activeCitation.quote}”</p>
          {activeCitation.sourceUrl && (
            <a
              href={activeCitation.sourceUrl}
              target="_blank"
              rel="noreferrer"
              className="mt-1 inline-flex items-center gap-1 text-[#1B4332] hover:underline"
            >
              <ExternalLink className="h-3 w-3" /> Open linked web snapshot URL
            </a>
          )}
        </div>
      )}

      {/* Body */}
      <div className="flex-1 overflow-y-auto scroll-quiet p-4">
        {loading && <p className="text-[13px] text-[#66756D]">Loading document...</p>}
        {error && (
          <div className="rounded-lg border border-[#E5B8B8] bg-[#FDF5F5] p-3 text-[13px] text-[#7A2020]">{error}</div>
        )}

        {detail && !loading && (
          <>
            {/* Original PDF.js Viewer */}
            {tab === 'original' && isPdf && (
              <div>
                <div className="mb-3 flex items-center justify-between gap-2 text-[12px] text-[#4A5951]">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={pageNumber <= 1}
                      onClick={() => setPageNumber((p) => Math.max(1, p - 1))}
                      aria-label="Previous page"
                      className="rounded border border-[#DFE4DD] p-1 hover:bg-[#F2F4F1] disabled:opacity-40 cursor-pointer"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </button>
                    <span className="px-2 font-mono tabular-nums">
                      Page {pageNumber} / {totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={pageNumber >= totalPages}
                      onClick={() => setPageNumber((p) => Math.min(totalPages, p + 1))}
                      aria-label="Next page"
                      className="rounded border border-[#DFE4DD] p-1 hover:bg-[#F2F4F1] disabled:opacity-40 cursor-pointer"
                    >
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setScale((s) => Math.max(0.75, Number((s - 0.15).toFixed(2))))}
                      aria-label="Zoom out"
                      className="rounded border border-[#DFE4DD] p-1 hover:bg-[#F2F4F1] cursor-pointer"
                    >
                      <ZoomOut className="h-3.5 w-3.5" />
                    </button>
                    <span className="font-mono text-[11px] tabular-nums w-10 text-center">{Math.round(scale * 100)}%</span>
                    <button
                      type="button"
                      onClick={() => setScale((s) => Math.min(1.8, Number((s + 0.15).toFixed(2))))}
                      aria-label="Zoom in"
                      className="rounded border border-[#DFE4DD] p-1 hover:bg-[#F2F4F1] cursor-pointer"
                    >
                      <ZoomIn className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {pdfError ? (
                  <div className="rounded-lg border border-[#E7DEC3] bg-[#FBF8F1] p-3 text-[12.5px] text-[#6B5728]">
                    {pdfError} Showing extracted text below instead.
                    <pre className="mt-2 whitespace-pre-wrap font-sans text-[13px] text-[#13261C]">
                      {currentPage?.cleanedText || currentPage?.rawText}
                    </pre>
                  </div>
                ) : (
                  <div className="relative overflow-auto rounded-lg border border-[#DFE4DD] bg-[#F2F4F1] p-2">
                    <div className="relative inline-block bg-white shadow-xs">
                      <canvas ref={canvasRef} className="block max-w-full h-auto" />
                      {pdfHighlights.map((box, idx) => (
                        <div
                          key={idx}
                          style={{ left: `${box.x}%`, top: `${box.y}%`, width: `${box.w}%`, height: `${box.h}%` }}
                          className="pointer-events-none absolute bg-[#B0924E]/28 border-b border-[#9C7F3F]"
                        />
                      ))}
                      {pdfHighlights.length === 0 &&
                        currentPage?.boundingBoxes.map((b, idx) => (
                          <div
                            key={`reg-${idx}`}
                            title={b.label || 'Flagged region estimate'}
                            style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }}
                            className="pointer-events-none absolute rounded border border-dashed border-[#9C7F3F] bg-[#B0924E]/12"
                          />
                        ))}
                    </div>
                  </div>
                )}

                {activeCitation && pdfHighlights.length === 0 && (
                  <p className="mt-2 text-[11.5px] text-[#66756D]">
                    Exact word-level coordinates were unavailable for this scanned passage. Showing page-level view; inspect Cleaned Text for the verbatim excerpt.
                  </p>
                )}
              </div>
            )}

            {/* Non-PDF original image / audio / text fallback */}
            {tab === 'original' && !isPdf && (
              <div className="space-y-3">
                {detail.document.mimeType.startsWith('image/') && (
                  <img
                    src={detail.downloadUrl}
                    alt={detail.document.title}
                    className="w-full rounded-lg border border-[#DFE4DD]"
                  />
                )}
                {detail.document.mimeType.startsWith('audio/') && (
                  <audio controls src={detail.downloadUrl} className="w-full" />
                )}
                <div className="rounded-lg border border-[#DFE4DD] bg-[#F8F9F7] p-3.5 text-[13.5px] leading-relaxed whitespace-pre-wrap text-[#1E3328]">
                  {highlightMatchingSnippet(currentPage?.cleanedText || currentPage?.rawText || '', activeQuote)}
                </div>
              </div>
            )}

            {/* Cleaned Text & Manual Correction */}
            {tab === 'cleaned' && currentPage && (
              <div className="space-y-3">
                <div className="flex items-center justify-between text-[12px] text-[#4A5951]">
                  <span className="tabular-nums">
                    Page {currentPage.pageNumber} · Quality {Math.round(currentPage.qualityScore * 100)}% · {currentPage.extractionMethod.replace('_', ' ')}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setEditing((e) => !e);
                      setEditText(currentPage.cleanedText || currentPage.rawText);
                    }}
                    className="text-[#1B4332] font-medium hover:underline cursor-pointer"
                  >
                    {editing ? 'Cancel edit' : 'Correct OCR text'}
                  </button>
                </div>

                {detail.pages.length > 1 && (
                  <div className="flex items-center gap-1 flex-wrap">
                    {detail.pages.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setPageNumber(p.pageNumber)}
                        className={`rounded px-2 py-1 font-mono text-[11px] tabular-nums cursor-pointer ${
                          p.pageNumber === pageNumber
                            ? 'bg-[#1B4332] text-white'
                            : 'bg-[#F2F4F1] text-[#4A5951] hover:text-[#13261C]'
                        }`}
                      >
                        {p.startTimestampSec !== undefined ? formatTimeSec(p.startTimestampSec) : `p.${p.pageNumber}`}
                      </button>
                    ))}
                  </div>
                )}

                {saveNotice && (
                  <div className="rounded-lg border border-[#CBD8CE] bg-[#F2F6F3] px-3 py-2 text-[12px] text-[#1B4332]">
                    {saveNotice}
                  </div>
                )}

                {currentPage.uncertainSpans.length > 0 && (
                  <div className="rounded-lg border border-[#E7DEC3] bg-[#FBF8F1] p-3 text-[12px]">
                    <div className="flex items-center gap-1.5 font-semibold text-[#806730] mb-1">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      <span>Flagged for human verification</span>
                    </div>
                    <ul className="space-y-1 text-[#5B4B24]">
                      {currentPage.uncertainSpans.map((flag, idx) => (
                        <li key={idx}>
                          <span className="font-medium">{flag.field}:</span> {flag.excerpt} — {flag.reason}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {editing ? (
                  <div className="space-y-2.5">
                    <textarea
                      rows={12}
                      value={editText}
                      onChange={(e) => setEditText(e.target.value)}
                      className="w-full rounded-lg border border-[#CBD3C8] p-3 text-[13px] leading-relaxed text-[#13261C] focus:border-[#1B4332] focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={saving}
                      onClick={handleSaveCorrection}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B4332] px-3.5 py-2 text-[12.5px] font-medium text-white hover:bg-[#143527] disabled:opacity-60 cursor-pointer"
                    >
                      <Save className="h-3.5 w-3.5" />
                      <span>{saving ? 'Saving...' : 'Save & Re-index'}</span>
                    </button>
                  </div>
                ) : (
                  <div className="rounded-lg border border-[#DFE4DD] bg-[#F8F9F7] p-3.5 text-[13.5px] leading-[1.68] whitespace-pre-wrap text-[#1E3328]">
                    {highlightMatchingSnippet(currentPage.cleanedText || currentPage.rawText, activeQuote)}
                  </div>
                )}

                {currentPage.noiseSuppressed.length > 0 && (
                  <div className="pt-2 border-t border-[#DFE4DD] text-[12px] text-[#66756D]">
                    <p className="font-medium text-[#4A5951] mb-1">
                      Suppressed from answers ({currentPage.noiseSuppressed.length}):
                    </p>
                    <p className="font-mono text-[11px]">{currentPage.noiseSuppressed.join(' · ')}</p>
                  </div>
                )}
              </div>
            )}

            {/* Raw Uncleaned Extraction */}
            {tab === 'raw' && currentPage && (
              <div className="space-y-2">
                <p className="text-[12px] text-[#66756D]">
                  Preserved original extracted text before watermark, stamp, and header suppression.
                </p>
                <pre className="overflow-x-auto rounded-lg border border-[#DFE4DD] bg-[#F8F9F7] p-3.5 font-mono text-[12px] leading-relaxed whitespace-pre-wrap text-[#1E3328]">
                  {currentPage.rawText || '(No native text extracted on this page)'}
                </pre>
              </div>
            )}

            {/* Version History */}
            {tab === 'versions' && (
              <div className="space-y-2.5">
                <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-[#13261C]">
                  <History className="h-4 w-4 text-[#4A5951]" />
                  <span>Document Version History</span>
                </div>
                {detail.versions.map((ver) => (
                  <div key={ver.id} className="rounded-lg border border-[#DFE4DD] bg-[#F8F9F7] px-3 py-2.5 text-[12.5px]">
                    <div className="flex items-center justify-between font-medium text-[#13261C]">
                      <span className="font-mono tabular-nums">Version {ver.versionNumber}</span>
                      <span className="text-[#66756D] tabular-nums">{formatDateShort(ver.createdAt)}</span>
                    </div>
                    <p className="mt-0.5 text-[#4A5951]">{ver.changeSummary}</p>
                    <p className="mt-1 font-mono text-[11px] text-[#66756D] truncate">SHA-256: {ver.sha256Hash}</p>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
};
