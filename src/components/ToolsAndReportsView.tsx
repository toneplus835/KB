import React, { useState } from 'react';
import { Download, Plus, Trash2, ArrowUpRight } from 'lucide-react';
import { apiDownloadFile, apiFetch, formatDateShort } from '../lib/api';
import { MarkdownRenderer } from './MarkdownRenderer';
import type { CitationRef, ReportRecord, ResearchTemplate, SavedAnswer } from '../../shared/types';

interface SavedAnswersViewProps {
  caseId: string;
  savedAnswers: SavedAnswer[];
  onOpenCitation: (citation: CitationRef) => void;
  onRefresh: () => Promise<void>;
}

export const SavedAnswersView: React.FC<SavedAnswersViewProps> = ({
  caseId,
  savedAnswers,
  onOpenCitation,
  onRefresh,
}) => {
  const [error, setError] = useState('');

  const handleExport = async (item: SavedAnswer, format: 'pdf' | 'docx') => {
    setError('');
    try {
      await apiDownloadFile(
        `/api/cases/${encodeURIComponent(caseId)}/reports/export`,
        {
          format,
          title: item.title,
          reportType: 'saved_answer',
          contentMarkdown: `${item.question ? `Question: ${item.question}\n\n` : ''}${item.answerMarkdown}`,
          citations: item.citations,
        },
        `${item.title.replace(/[^\w\-]+/g, '_')}.${format}`
      );
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed.');
    }
  };

  const handleDelete = async (id: string) => {
    await apiFetch(`/api/saved-answers/${encodeURIComponent(id)}`, { method: 'DELETE' });
    await onRefresh();
  };

  return (
    <div className="mx-auto max-w-[960px] px-5 py-6 sm:px-8 space-y-5">
      <div>
        <h2 className="font-serif text-[26px] font-semibold text-[#13261C]">Saved Answers</h2>
        <p className="mt-1 text-[14px] text-[#4A5951]">
          Verified findings bookmarked from research chats, ready to export as PDF or DOCX with source references.
        </p>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-[#E5B8B8] bg-[#FDF5F5] px-4 py-2.5 text-[13px] text-[#7A2020]">
          {error}
        </div>
      )}

      {savedAnswers.length === 0 ? (
        <div className="rounded-xl border border-[#DFE4DD] bg-white px-6 py-10 text-center text-[13.5px] text-[#66756D]">
          No saved answers yet. Click Save on any verified research response in chat to keep it here.
        </div>
      ) : (
        <div className="space-y-4">
          {savedAnswers.map((item) => (
            <article key={item.id} className="rounded-xl border border-[#DFE4DD] bg-white p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-serif text-[18px] font-semibold text-[#13261C]">{item.title}</h3>
                  <p className="text-[12px] text-[#66756D] tabular-nums">
                    {formatDateShort(item.createdAt)} · {item.citations.length} reference(s)
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleExport(item, 'pdf')}
                    className="inline-flex items-center gap-1 rounded-md border border-[#CBD3C8] px-2.5 py-1.5 text-[12px] font-medium text-[#13261C] hover:bg-[#F2F4F1] cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" /> PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExport(item, 'docx')}
                    className="inline-flex items-center gap-1 rounded-md border border-[#CBD3C8] px-2.5 py-1.5 text-[12px] font-medium text-[#13261C] hover:bg-[#F2F4F1] cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" /> DOCX
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(item.id)}
                    aria-label="Delete saved answer"
                    className="rounded-md p-1.5 text-[#4A5951] hover:bg-[#FDF5F5] hover:text-[#8B2020] cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
              <MarkdownRenderer content={item.answerMarkdown} citations={item.citations} onCitationClick={onOpenCitation} />
            </article>
          ))}
        </div>
      )}
    </div>
  );
};

interface ToolsAndReportsViewProps {
  caseId: string;
  templates: ResearchTemplate[];
  reports: ReportRecord[];
  onRunTemplate: (template: ResearchTemplate) => void;
  onRefresh: () => Promise<void>;
}

export const ToolsAndReportsView: React.FC<ToolsAndReportsViewProps> = ({
  caseId,
  templates,
  reports,
  onRunTemplate,
  onRefresh,
}) => {
  const [showNew, setShowNew] = useState(false);
  const [name, setName] = useState('');
  const [category, setCategory] = useState('agreement_review');
  const [description, setDescription] = useState('');
  const [promptTemplate, setPromptTemplate] = useState('');
  const [error, setError] = useState('');

  const handleCreateTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiFetch('/api/templates', {
        method: 'POST',
        body: JSON.stringify({ name, category, description, promptTemplate }),
      });
      setName('');
      setDescription('');
      setPromptTemplate('');
      setShowNew(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save template.');
    }
  };

  const handleRedownload = async (rep: ReportRecord, format: 'pdf' | 'docx') => {
    await apiDownloadFile(
      `/api/cases/${encodeURIComponent(caseId)}/reports/export`,
      { format, title: rep.title, reportType: rep.reportType, contentMarkdown: rep.contentMarkdown, citations: rep.citations },
      `${rep.title.replace(/[^\w\-]+/g, '_')}.${format}`
    );
  };

  return (
    <div className="mx-auto max-w-[1000px] px-5 py-6 sm:px-8 space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-serif text-[26px] font-semibold text-[#13261C]">Research Tools &amp; Reports</h2>
          <p className="mt-1 text-[14px] text-[#4A5951]">
            Run repeatable workflows for agreement reviews, opposing arguments, timelines, student explainers, and custom templates.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowNew((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B4332] px-4 py-2 text-[13px] font-medium text-white hover:bg-[#143527] cursor-pointer"
        >
          <Plus className="h-4 w-4" />
          <span>New Template</span>
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-[#E5B8B8] bg-[#FDF5F5] px-4 py-2.5 text-[13px] text-[#7A2020]">
          {error}
        </div>
      )}

      {showNew && (
        <form onSubmit={handleCreateTemplate} className="rounded-xl border border-[#DFE4DD] bg-white p-4 space-y-3">
          <div className="grid sm:grid-cols-2 gap-3">
            <input
              type="text"
              required
              placeholder="Template name (e.g., Lease Indemnity Audit)"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="rounded-lg border border-[#CBD3C8] px-3 py-2 text-[13px] focus:border-[#1B4332] focus:outline-none"
            />
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="rounded-lg border border-[#CBD3C8] bg-white px-3 py-2 text-[13px] focus:border-[#1B4332] focus:outline-none"
            >
              <option value="agreement_review">Agreement Review</option>
              <option value="opposing_arguments">Opposing Arguments</option>
              <option value="timeline">Timeline Builder</option>
              <option value="student_explainer">Student Explainer</option>
              <option value="custom">Custom Workflow</option>
            </select>
          </div>
          <input
            type="text"
            placeholder="Short description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full rounded-lg border border-[#CBD3C8] px-3 py-2 text-[13px] focus:border-[#1B4332] focus:outline-none"
          />
          <textarea
            rows={3}
            required
            placeholder="Prompt instructions to run against selected case documents..."
            value={promptTemplate}
            onChange={(e) => setPromptTemplate(e.target.value)}
            className="w-full rounded-lg border border-[#CBD3C8] px-3 py-2 text-[13px] focus:border-[#1B4332] focus:outline-none"
          />
          <div className="flex items-center gap-2">
            <button type="submit" className="rounded-lg bg-[#1B4332] px-4 py-2 text-[13px] font-medium text-white cursor-pointer">
              Save Template
            </button>
            <button type="button" onClick={() => setShowNew(false)} className="px-3 py-2 text-[13px] text-[#4A5951] cursor-pointer">
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="grid sm:grid-cols-2 gap-4">
        {templates.map((tpl) => (
          <div key={tpl.id} className="flex flex-col justify-between rounded-xl border border-[#DFE4DD] bg-white p-4">
            <div>
              <p className="text-[11.5px] font-medium text-[#806730]">{tpl.category.replace('_', ' ')}</p>
              <h3 className="mt-1 font-serif text-[17px] font-semibold text-[#13261C]">{tpl.name}</h3>
              <p className="mt-1.5 text-[13px] leading-relaxed text-[#4A5951]">{tpl.description || tpl.promptTemplate}</p>
            </div>
            <div className="mt-4 pt-3 border-t border-[#EFF2EE] flex items-center justify-between">
              <button
                type="button"
                onClick={() => onRunTemplate(tpl)}
                className="inline-flex items-center gap-1 text-[13px] font-medium text-[#1B4332] hover:underline cursor-pointer"
              >
                <span>Run in Research Chat</span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
              {!tpl.isShared && (
                <button
                  type="button"
                  onClick={async () => {
                    await apiFetch(`/api/templates/${encodeURIComponent(tpl.id)}`, { method: 'DELETE' });
                    await onRefresh();
                  }}
                  aria-label={`Delete template ${tpl.name}`}
                  className="text-[#66756D] hover:text-[#8B2020] cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      <section className="space-y-3">
        <h3 className="font-serif text-[20px] font-semibold text-[#13261C]">Exported Reports</h3>
        {reports.length === 0 ? (
          <p className="text-[13.5px] text-[#66756D]">
            No exported PDF or DOCX reports in this matter yet. Export any assistant answer or saved finding to generate a cited memorandum.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-[#DFE4DD] bg-white">
            <table className="w-full border-collapse text-left text-[13px]">
              <thead className="border-b border-[#DFE4DD] bg-[#F8F9F7] text-[12px] text-[#4A5951]">
                <tr>
                  <th className="px-4 py-2.5">Report Title</th>
                  <th className="px-4 py-2.5">Date</th>
                  <th className="px-4 py-2.5">Citations</th>
                  <th className="px-4 py-2.5 text-right">Download</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DFE4DD]">
                {reports.map((rep) => (
                  <tr key={rep.id} className="hover:bg-[#F8F9F7]">
                    <td className="px-4 py-3 font-medium text-[#13261C]">{rep.title}</td>
                    <td className="px-4 py-3 text-[#4A5951] tabular-nums">{formatDateShort(rep.createdAt)}</td>
                    <td className="px-4 py-3 font-mono text-[12px] text-[#4A5951] tabular-nums">{rep.citations.length}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => void handleRedownload(rep, 'pdf')}
                        className="mr-2 text-[12px] font-medium text-[#1B4332] hover:underline cursor-pointer"
                      >
                        PDF
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRedownload(rep, 'docx')}
                        className="text-[12px] font-medium text-[#1B4332] hover:underline cursor-pointer"
                      >
                        DOCX
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
