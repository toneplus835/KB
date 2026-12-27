import React, { useState } from 'react';
import { Check, ExternalLink, Globe, RefreshCw, ShieldAlert, X } from 'lucide-react';
import { apiFetch, formatDateShort } from '../lib/api';
import type { WebsiteSource } from '../../shared/types';

interface WebSourcesViewProps {
  caseId: string;
  websites: WebsiteSource[];
  onRefresh: () => Promise<void>;
}

export const WebSourcesView: React.FC<WebSourcesViewProps> = ({ caseId, websites, onRefresh }) => {
  const [url, setUrl] = useState('');
  const [sourceMode, setSourceMode] = useState<'page' | 'sitemap'>('page');
  const [refreshHours, setRefreshHours] = useState(168);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [diffId, setDiffId] = useState<string | null>(null);

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await apiFetch(`/api/cases/${encodeURIComponent(caseId)}/websites/import`, {
        method: 'POST',
        body: JSON.stringify({ url: url.trim(), sourceMode, refreshIntervalHours: refreshHours }),
      });
      setUrl('');
      setNotice('Public snapshot fetched. Review and click Approve before it enters research retrieval.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleApprove = async (id: string, approved: boolean) => {
    setError('');
    setNotice('');
    try {
      await apiFetch(`/api/websites/${encodeURIComponent(id)}/approve`, {
        method: 'POST',
        body: JSON.stringify({ approved }),
      });
      setNotice(approved ? 'Snapshot approved and queued for indexing.' : 'Snapshot rejected.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed.');
    }
  };

  const handleRefreshOne = async (id: string) => {
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ changed: boolean }>(`/api/websites/${encodeURIComponent(id)}/refresh`, {
        method: 'POST',
      });
      setNotice(
        res.changed
          ? 'Source changed since last snapshot. Re-approval required.'
          : 'Checked cleanly — content matches previous snapshot.'
      );
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Refresh failed.');
    }
  };

  return (
    <div className="mx-auto max-w-[1000px] px-5 py-6 sm:px-8 space-y-6">
      <div>
        <h2 className="font-serif text-[26px] font-semibold text-[#13261C]">Authorised Website Sources</h2>
        <p className="mt-1 text-[14px] text-[#4A5951]">
          Import permitted public pages or sitemaps (for example bare acts, court circulars, or official notifications). Changes require review before re-entering citations.
        </p>
      </div>

      <form onSubmit={handleImport} className="rounded-xl border border-[#DFE4DD] bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <input
            type="url"
            required
            placeholder="https://legislative.gov.in/..."
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            className="flex-1 min-w-[260px] rounded-lg border border-[#CBD3C8] px-3.5 py-2 text-[13.5px] focus:border-[#1B4332] focus:outline-none"
          />
          <select
            value={sourceMode}
            onChange={(e) => setSourceMode(e.target.value as 'page' | 'sitemap')}
            className="rounded-lg border border-[#CBD3C8] bg-white px-3 py-2 text-[13px] focus:border-[#1B4332] focus:outline-none"
          >
            <option value="page">Single Page</option>
            <option value="sitemap">Sitemap XML</option>
          </select>
          <select
            value={refreshHours}
            onChange={(e) => setRefreshHours(Number(e.target.value))}
            className="rounded-lg border border-[#CBD3C8] bg-white px-3 py-2 text-[13px] focus:border-[#1B4332] focus:outline-none"
          >
            <option value={24}>Refresh daily</option>
            <option value={168}>Refresh weekly</option>
            <option value={720}>Refresh monthly</option>
          </select>
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B4332] px-4 py-2 text-[13px] font-medium text-white hover:bg-[#143527] whitespace-nowrap cursor-pointer disabled:opacity-60"
          >
            <Globe className="h-4 w-4" />
            <span>{busy ? 'Fetching...' : 'Import URL'}</span>
          </button>
        </div>
        <div className="flex items-start gap-2 text-[12px] text-[#66756D]">
          <ShieldAlert className="h-3.5 w-3.5 shrink-0 mt-0.5 text-[#1B4332]" />
          <span>
            Private, loopback, and local network addresses (e.g., localhost, 127.0.0.1, 10.x.x.x, 169.254.x.x) and redirects are automatically blocked.
          </span>
        </div>
      </form>

      {error && (
        <div role="alert" className="rounded-lg border border-[#E5B8B8] bg-[#FDF5F5] px-4 py-2.5 text-[13px] text-[#7A2020]">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-lg border border-[#CBD8CE] bg-[#F2F6F3] px-4 py-2.5 text-[13px] text-[#1B4332]">
          {notice}
        </div>
      )}

      <div className="space-y-3">
        {websites.length === 0 ? (
          <div className="rounded-xl border border-[#DFE4DD] bg-white px-6 py-10 text-center text-[13.5px] text-[#66756D]">
            No website snapshots added to this matter yet.
          </div>
        ) : (
          websites.map((ws) => {
            const showDiff = diffId === ws.id;
            return (
              <div key={ws.id} className="rounded-xl border border-[#DFE4DD] bg-white p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <a
                      href={ws.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 text-[14px] font-medium text-[#13261C] hover:text-[#1B4332] hover:underline break-all"
                    >
                      <span>{ws.url}</span>
                      <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                    </a>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[12px] text-[#66756D] tabular-nums">
                      <span
                        className={
                          ws.approvalStatus === 'approved'
                            ? 'text-[#1B4332] font-medium'
                            : ws.approvalStatus === 'rejected'
                              ? 'text-[#8B2020] font-medium'
                              : 'text-[#806730] font-medium'
                        }
                      >
                        {ws.approvalStatus === 'approved' ? 'Approved' : ws.approvalStatus === 'rejected' ? 'Rejected' : 'Pending approval'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{ws.sourceMode}</span>
                      <span aria-hidden="true">·</span>
                      <span>Every {ws.refreshIntervalHours}h</span>
                      <span aria-hidden="true">·</span>
                      <span>Checked {formatDateShort(ws.lastCheckedAt)}</span>
                    </div>
                    <p className="mt-1 text-[12.5px] text-[#4A5951]">{ws.statusMessage}</p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setDiffId(showDiff ? null : ws.id)}
                      className="rounded-md border border-[#CBD3C8] px-2.5 py-1.5 text-[12px] font-medium text-[#13261C] hover:bg-[#F2F4F1] cursor-pointer"
                    >
                      {showDiff ? 'Hide Diff' : 'Compare Versions'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRefreshOne(ws.id)}
                      title="Refresh snapshot"
                      className="rounded-md border border-[#CBD3C8] p-1.5 text-[#4A5951] hover:bg-[#F2F4F1] cursor-pointer"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                    </button>
                    {ws.approvalStatus !== 'approved' && (
                      <button
                        type="button"
                        onClick={() => void handleApprove(ws.id, true)}
                        className="inline-flex items-center gap-1 rounded-md bg-[#1B4332] px-2.5 py-1.5 text-[12px] font-medium text-white hover:bg-[#143527] cursor-pointer"
                      >
                        <Check className="h-3.5 w-3.5" />
                        <span>Approve</span>
                      </button>
                    )}
                    {ws.approvalStatus === 'pending' && (
                      <button
                        type="button"
                        onClick={() => void handleApprove(ws.id, false)}
                        className="inline-flex items-center gap-1 rounded-md border border-[#E5B8B8] px-2.5 py-1.5 text-[12px] font-medium text-[#7A2020] hover:bg-[#FDF5F5] cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" />
                        <span>Reject</span>
                      </button>
                    )}
                  </div>
                </div>

                {showDiff && (
                  <div className="grid sm:grid-cols-2 gap-3 pt-2 border-t border-[#DFE4DD]">
                    <div>
                      <p className="text-[11.5px] font-semibold text-[#66756D] mb-1">Previous snapshot</p>
                      <pre className="max-h-56 overflow-auto rounded-lg border border-[#DFE4DD] bg-[#F8F9F7] p-3 font-mono text-[11.5px] whitespace-pre-wrap text-[#4A5951]">
                        {ws.previousSnapshot || '(No earlier snapshot recorded yet)'}
                      </pre>
                    </div>
                    <div>
                      <p className="text-[11.5px] font-semibold text-[#1B4332] mb-1">Latest snapshot</p>
                      <pre className="max-h-56 overflow-auto rounded-lg border border-[#CBD8CE] bg-[#F2F6F3] p-3 font-mono text-[11.5px] whitespace-pre-wrap text-[#13261C]">
                        {ws.latestSnapshot}
                      </pre>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
