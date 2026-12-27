import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckSquare,
  FilePlus2,
  FolderPlus,
  RefreshCw,
  Search,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiFetch, fileToBase64, formatBytes, formatDateShort } from '../lib/api';
import type { CollectionRecord, DocumentRecord, IngestionJob } from '../../shared/types';

interface KnowledgeBaseViewProps {
  caseId: string;
  documents: DocumentRecord[];
  collections: CollectionRecord[];
  jobs: IngestionJob[];
  selectedDocIds: string[];
  onToggleSelectDoc: (docId: string) => void;
  onSelectAllDocs: (ids: string[]) => void;
  onOpenViewer: (docId: string) => void;
  onRefresh: () => Promise<void>;
}

export const KnowledgeBaseView: React.FC<KnowledgeBaseViewProps> = ({
  caseId,
  documents,
  collections,
  jobs,
  selectedDocIds,
  onToggleSelectDoc,
  onSelectAllDocs,
  onOpenViewer,
  onRefresh,
}) => {
  const [search, setSearch] = useState('');
  const [collectionFilter, setCollectionFilter] = useState<string>('all');
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [uploadNotice, setUploadNotice] = useState('');
  const [showPaste, setShowPaste] = useState(false);
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteText, setPasteText] = useState('');
  const [newCollectionName, setNewCollectionName] = useState('');
  const [showNewCol, setShowNewCol] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploading(true);
    setUploadError('');
    setUploadNotice('');
    let duplicates = 0;

    try {
      for (const file of Array.from(fileList)) {
        const base64Content = await fileToBase64(file);
        const res = await apiFetch<{ isDuplicate: boolean; document: DocumentRecord }>(
          `/api/cases/${encodeURIComponent(caseId)}/documents/upload`,
          {
            method: 'POST',
            body: JSON.stringify({
              title: file.name.replace(/\.[^.]+$/, ''),
              filename: file.name,
              mimeType: file.type || (file.name.endsWith('.md') ? 'text/markdown' : 'application/octet-stream'),
              base64Content,
              collectionId: collectionFilter !== 'all' ? collectionFilter : null,
            }),
          }
        );
        if (res.isDuplicate) duplicates += 1;
      }
      setUploadNotice(
        duplicates > 0
          ? `Uploaded ${fileList.length} file(s). ${duplicates} matched an existing file hash (flagged as duplicate).`
          : `Queued ${fileList.length} file(s) for extraction and indexing.`
      );
      await onRefresh();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handlePasteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pasteTitle.trim() || !pasteText.trim()) return;
    setUploading(true);
    setUploadError('');
    try {
      await apiFetch(`/api/cases/${encodeURIComponent(caseId)}/documents/upload`, {
        method: 'POST',
        body: JSON.stringify({
          title: pasteTitle.trim(),
          pastedText: pasteText.trim(),
          collectionId: collectionFilter !== 'all' ? collectionFilter : null,
        }),
      });
      setPasteTitle('');
      setPasteText('');
      setShowPaste(false);
      setUploadNotice('Pasted text queued for indexing.');
      await onRefresh();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Could not save pasted note.');
    } finally {
      setUploading(false);
    }
  };

  const handleCreateCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCollectionName.trim()) return;
    try {
      await apiFetch(`/api/cases/${encodeURIComponent(caseId)}/collections`, {
        method: 'POST',
        body: JSON.stringify({ name: newCollectionName.trim() }),
      });
      setNewCollectionName('');
      setShowNewCol(false);
      await onRefresh();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Failed to create collection.');
    }
  };

  const handleReprocess = async (docId: string) => {
    try {
      await apiFetch(`/api/documents/${encodeURIComponent(docId)}/reprocess`, { method: 'POST' });
      setUploadNotice('Reprocessing job queued.');
      await onRefresh();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Reprocess failed.');
    }
  };

  const handleDelete = async (doc: DocumentRecord) => {
    try {
      await apiFetch(`/api/documents/${encodeURIComponent(doc.id)}`, { method: 'DELETE' });
      setUploadNotice(`"${doc.title}" disabled immediately and derived data purged.`);
      await onRefresh();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  const filtered = documents.filter((doc) => {
    if (collectionFilter !== 'all' && doc.collectionId !== collectionFilter) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      doc.title.toLowerCase().includes(q) ||
      doc.docType.toLowerCase().includes(q) ||
      doc.tags.some((t) => t.toLowerCase().includes(q))
    );
  });

  const activeJobs = jobs.filter((j) => j.status === 'queued' || j.status === 'running');

  return (
    <div className="mx-auto max-w-[1100px] px-5 py-6 sm:px-8 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="font-serif text-[26px] font-semibold text-[#13261C]">Knowledge Base</h2>
          <p className="mt-1 text-[14px] text-[#4A5951]">
            Upload PDFs, scanned records, DOCX, spreadsheets, images, audio/video, or pasted notes. Sources are private to this matter.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowPaste((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD3C8] bg-white px-3.5 py-2 text-[13px] font-medium text-[#13261C] hover:bg-[#F2F4F1] whitespace-nowrap cursor-pointer"
          >
            <FilePlus2 className="h-4 w-4" />
            <span>Paste Text</span>
          </button>
          <button
            type="button"
            onClick={() => setShowNewCol((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD3C8] bg-white px-3.5 py-2 text-[13px] font-medium text-[#13261C] hover:bg-[#F2F4F1] whitespace-nowrap cursor-pointer"
          >
            <FolderPlus className="h-4 w-4" />
            <span>New Collection</span>
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B4332] px-4 py-2 text-[13px] font-medium text-white hover:bg-[#143527] whitespace-nowrap cursor-pointer"
          >
            <Upload className="h-4 w-4" />
            <span>{uploading ? 'Uploading...' : 'Upload Files'}</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            accept=".pdf,.doc,.docx,.txt,.md,.csv,.xls,.xlsx,.png,.jpg,.jpeg,.webp,.mp3,.wav,.webm,.mp4,.ogg"
            onChange={(e) => void handleFiles(e.target.files)}
          />
        </div>
      </div>

      {/* Drag & drop area */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void handleFiles(e.dataTransfer.files);
        }}
        className={`rounded-xl border border-dashed px-6 py-5 text-center transition-colors ${
          dragging ? 'border-[#1B4332] bg-[#E8F0EB]' : 'border-[#CBD3C8] bg-white'
        }`}
      >
        <p className="text-[13.5px] font-medium text-[#13261C]">
          Drop legal files here to upload and index (max 50 MB each)
        </p>
        <p className="mt-1 text-[12px] text-[#66756D]">
          PDF · Scanned PDF · DOCX · TXT · Markdown · CSV / XLSX · PNG / JPG / WEBP · Audio / Video (timestamped)
        </p>
      </div>

      {uploadError && (
        <div role="alert" className="rounded-lg border border-[#E5B8B8] bg-[#FDF5F5] px-4 py-2.5 text-[13px] text-[#7A2020]">
          {uploadError}
        </div>
      )}
      {uploadNotice && (
        <div role="status" className="rounded-lg border border-[#CBD8CE] bg-[#F2F6F3] px-4 py-2.5 text-[13px] text-[#1B4332]">
          {uploadNotice}
        </div>
      )}

      {showNewCol && (
        <form onSubmit={handleCreateCollection} className="flex flex-wrap items-center gap-2 rounded-lg border border-[#DFE4DD] bg-white p-3">
          <input
            type="text"
            required
            placeholder="Collection name (e.g., Witness Statements)"
            value={newCollectionName}
            onChange={(e) => setNewCollectionName(e.target.value)}
            className="flex-1 min-w-[220px] rounded-md border border-[#CBD3C8] px-3 py-1.5 text-[13px] focus:border-[#1B4332] focus:outline-none"
          />
          <button type="submit" className="rounded-md bg-[#1B4332] px-3.5 py-1.5 text-[12.5px] font-medium text-white cursor-pointer">
            Create
          </button>
          <button type="button" onClick={() => setShowNewCol(false)} className="rounded-md px-3 py-1.5 text-[12.5px] text-[#4A5951] cursor-pointer">
            Cancel
          </button>
        </form>
      )}

      {showPaste && (
        <form onSubmit={handlePasteSubmit} className="space-y-3 rounded-xl border border-[#DFE4DD] bg-white p-4">
          <input
            type="text"
            required
            placeholder="Source title (e.g., Counsel Conference Note — 2 April 2026)"
            value={pasteTitle}
            onChange={(e) => setPasteTitle(e.target.value)}
            className="w-full rounded-lg border border-[#CBD3C8] px-3 py-2 text-[13.5px] focus:border-[#1B4332] focus:outline-none"
          />
          <textarea
            rows={5}
            required
            placeholder="Paste clause text, statutory excerpt, or email record..."
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            className="w-full rounded-lg border border-[#CBD3C8] px-3 py-2 text-[13.5px] focus:border-[#1B4332] focus:outline-none"
          />
          <div className="flex items-center gap-2">
            <button type="submit" disabled={uploading} className="rounded-lg bg-[#1B4332] px-4 py-2 text-[13px] font-medium text-white cursor-pointer">
              Save &amp; Index
            </button>
            <button type="button" onClick={() => setShowPaste(false)} className="rounded-lg px-3 py-2 text-[13px] text-[#4A5951] cursor-pointer">
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Active background job queue */}
      {activeJobs.length > 0 && (
        <div className="rounded-xl border border-[#CBD8CE] bg-[#F2F6F3] p-4 space-y-2">
          <div className="flex items-center justify-between text-[13px] font-medium text-[#13261C]">
            <span>Active processing queue ({activeJobs.length})</span>
            <button type="button" onClick={() => void onRefresh()} className="text-[12px] text-[#1B4332] hover:underline cursor-pointer">
              Refresh status
            </button>
          </div>
          {activeJobs.map((job) => (
            <div key={job.id} className="space-y-1">
              <div className="flex justify-between text-[12px] text-[#33463B]">
                <span>{job.documentTitle || job.jobType} — {job.currentStep}</span>
                <span className="font-mono tabular-nums">{job.progressPct}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white">
                <div className="h-full bg-[#1B4332] transition-all" style={{ width: `${job.progressPct}%` }} />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Search & Collection Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 flex-wrap bg-[#F2F4F1] p-1 rounded-lg">
          <button
            type="button"
            onClick={() => setCollectionFilter('all')}
            className={`rounded-md px-3 py-1.5 text-[12.5px] font-medium whitespace-nowrap cursor-pointer ${
              collectionFilter === 'all' ? 'bg-white text-[#13261C]' : 'text-[#4A5951] hover:text-[#13261C]'
            }`}
          >
            All Sources
          </button>
          {collections.map((col) => (
            <button
              key={col.id}
              type="button"
              onClick={() => setCollectionFilter(col.id)}
              className={`rounded-md px-3 py-1.5 text-[12.5px] font-medium whitespace-nowrap cursor-pointer ${
                collectionFilter === col.id ? 'bg-white text-[#13261C]' : 'text-[#4A5951] hover:text-[#13261C]'
              }`}
            >
              {col.name}
            </button>
          ))}
        </div>

        <div className="relative flex-1 min-w-[220px] max-w-[300px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#66756D]" />
          <input
            type="search"
            placeholder="Filter documents or tags..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-lg border border-[#CBD3C8] bg-white pl-8 pr-3 py-1.5 text-[13px] focus:border-[#1B4332] focus:outline-none"
          />
        </div>
      </div>

      {/* Document Table */}
      <div className="overflow-x-auto rounded-xl border border-[#DFE4DD] bg-white">
        <table className="w-full border-collapse text-left text-[13px]">
          <thead className="border-b border-[#DFE4DD] bg-[#F8F9F7] text-[12px] font-medium text-[#4A5951]">
            <tr>
              <th className="px-3 py-2.5 w-10">
                <button
                  type="button"
                  onClick={() =>
                    selectedDocIds.length === filtered.length
                      ? onSelectAllDocs([])
                      : onSelectAllDocs(filtered.map((d) => d.id))
                  }
                  aria-label="Toggle select all documents"
                  className="text-[#4A5951] hover:text-[#13261C] cursor-pointer"
                >
                  {filtered.length > 0 && selectedDocIds.length === filtered.length ? (
                    <CheckSquare className="h-4 w-4 text-[#1B4332]" />
                  ) : (
                    <Square className="h-4 w-4" />
                  )}
                </button>
              </th>
              <th className="px-3 py-2.5">Source Title</th>
              <th className="px-3 py-2.5">Type &amp; Date</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-3 py-2.5 text-right">Size</th>
              <th className="px-3 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#DFE4DD]">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-[#66756D]">
                  No documents match this filter yet. Upload a PDF, scan, or paste legal text to start indexing.
                </td>
              </tr>
            ) : (
              filtered.map((doc) => {
                const isSelected = selectedDocIds.includes(doc.id);
                return (
                  <tr key={doc.id} className="hover:bg-[#F8F9F7]">
                    <td className="px-3 py-3 align-top">
                      <button
                        type="button"
                        onClick={() => onToggleSelectDoc(doc.id)}
                        aria-label={`Select ${doc.title} for research chat`}
                        className="cursor-pointer mt-0.5"
                      >
                        {isSelected ? (
                          <CheckSquare className="h-4 w-4 text-[#1B4332]" />
                        ) : (
                          <Square className="h-4 w-4 text-[#9FA99C]" />
                        )}
                      </button>
                    </td>
                    <td className="px-3 py-3 align-top">
                      <button
                        type="button"
                        onClick={() => onOpenViewer(doc.id)}
                        className="text-left font-medium text-[#13261C] hover:text-[#1B4332] hover:underline cursor-pointer"
                      >
                        {doc.title}
                      </button>
                      <div className="mt-0.5 text-[11.5px] text-[#66756D]">
                        {doc.tags.join(' · ') || 'Untagged'}
                        {doc.duplicateOf ? ' · Duplicate hash detected' : ''}
                        {doc.isSignedVerified === false ? ' · Unexecuted / unsigned' : ''}
                      </div>
                    </td>
                    <td className="px-3 py-3 align-top whitespace-nowrap text-[#4A5951] tabular-nums">
                      <div>{doc.docType.replace('_', ' ')}</div>
                      <div className="text-[11.5px] text-[#66756D]">
                        v{doc.currentVersion} · {doc.pageCount}p · {formatDateShort(doc.documentDate)}
                      </div>
                    </td>
                    <td className="px-3 py-3 align-top">
                      {doc.status === 'needs_review' ? (
                        <div className="inline-flex items-center gap-1 text-[#806730] font-medium whitespace-nowrap">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          <span>Needs review ({doc.uncertainFlags.length})</span>
                        </div>
                      ) : doc.status === 'ready' ? (
                        <span className="text-[#1B4332] font-medium whitespace-nowrap">Ready</span>
                      ) : doc.status === 'error' ? (
                        <span className="text-[#8B2020] font-medium whitespace-nowrap">Error</span>
                      ) : (
                        <span className="text-[#4A5951] whitespace-nowrap">{doc.status}</span>
                      )}
                      <div className="text-[11px] text-[#66756D] max-w-[230px] truncate">{doc.statusMessage}</div>
                    </td>
                    <td className="px-3 py-3 align-top text-right font-mono text-[12px] text-[#4A5951] tabular-nums whitespace-nowrap">
                      {formatBytes(doc.fileSizeBytes)}
                    </td>
                    <td className="px-3 py-3 align-top text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleReprocess(doc.id)}
                          title="Reprocess into new version"
                          className="rounded p-1.5 text-[#4A5951] hover:bg-[#E8F0EB] hover:text-[#1B4332] cursor-pointer"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(doc)}
                          title="Disable immediately & purge derived data"
                          className="rounded p-1.5 text-[#4A5951] hover:bg-[#FDF5F5] hover:text-[#8B2020] cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
