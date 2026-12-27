import React from 'react';
import type { CitationRef } from '../../shared/types';

interface MarkdownRendererProps {
  content: string;
  citations?: CitationRef[];
  onCitationClick?: (citation: CitationRef) => void;
}

function renderInline(
  text: string,
  citations: CitationRef[],
  onCitationClick?: (citation: CitationRef) => void
): React.ReactNode[] {
  // Tokenize **bold**, `code`, and inline [1] citation references safely without innerHTML
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\[\d+\])/g;
  const parts = text.split(pattern);

  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[#13261C]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={idx} className="rounded bg-[#F2F4F1] px-1.5 py-0.5 font-mono text-[12px] text-[#1B4332]">
          {part.slice(1, -1)}
        </code>
      );
    }
    const citMatch = part.match(/^\[(\d+)\]$/);
    if (citMatch) {
      const citIndex = Number(citMatch[1]) - 1;
      const citation = citations[citIndex];
      if (citation && onCitationClick) {
        return (
          <button
            key={idx}
            type="button"
            onClick={() => onCitationClick(citation)}
            title={`${citation.documentTitle} · p. ${citation.pageNumber}`}
            className="mx-0.5 inline-flex items-center rounded bg-[#F6F0E1] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[#806730] tabular-nums transition-colors hover:bg-[#1B4332] hover:text-white cursor-pointer"
          >
            {part}
          </button>
        );
      }
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({
  content,
  citations = [],
  onCitationClick,
}) => {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Markdown table block
    if (trimmed.startsWith('|') && i + 1 < lines.length && lines[i + 1].trim().match(/^\|[\s\-:|]+\|$/)) {
      const headerCells = trimmed.split('|').slice(1, -1).map((c) => c.trim());
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        bodyRows.push(lines[i].trim().split('|').slice(1, -1).map((c) => c.trim()));
        i += 1;
      }
      blocks.push(
        <div key={`tbl-${i}`} className="my-3 overflow-x-auto rounded-lg border border-[#DFE4DD]">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead className="bg-[#F2F4F1] text-[#13261C]">
              <tr>
                {headerCells.map((h, ci) => (
                  <th key={ci} className="border-b border-[#DFE4DD] px-3 py-2 font-semibold whitespace-nowrap">
                    {renderInline(h, citations, onCitationClick)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DFE4DD] bg-white">
              {bodyRows.map((row, ri) => (
                <tr key={ri} className="hover:bg-[#F8F9F7]">
                  {row.map((cell, ci) => (
                    <td key={ci} className="px-3 py-2 text-[#1E3328] align-top tabular-nums">
                      {renderInline(cell, citations, onCitationClick)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Headings
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.*)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2];
      const cls =
        level <= 2
          ? 'mt-4 mb-2 font-serif text-[17px] font-semibold text-[#13261C]'
          : 'mt-3 mb-1.5 text-[14px] font-semibold text-[#1B4332]';
      blocks.push(
        <div key={`h-${i}`} className={cls}>
          {renderInline(text, citations, onCitationClick)}
        </div>
      );
      i += 1;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push(
        <blockquote
          key={`bq-${i}`}
          className="my-2.5 rounded-lg border border-[#DFE4DD] bg-[#F8F9F7] px-3.5 py-2.5 text-[13.5px] leading-relaxed text-[#33463B]"
        >
          {renderInline(quoteLines.join(' '), citations, onCitationClick)}
        </blockquote>
      );
      continue;
    }

    // Bullet list
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="my-2 space-y-1.5 pl-5 list-disc marker:text-[#9C7F3F] text-[14px] leading-relaxed text-[#1E3328]">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item, citations, onCitationClick)}</li>
          ))}
        </ul>
      );
      continue;
    }

    // Numbered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="my-2 space-y-1.5 pl-5 list-decimal marker:text-[#4A5951] marker:font-mono text-[14px] leading-relaxed text-[#1E3328]">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item, citations, onCitationClick)}</li>
          ))}
        </ol>
      );
      continue;
    }

    // Paragraph
    const pLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith('#') &&
      !lines[i].trim().startsWith('>') &&
      !lines[i].trim().startsWith('|') &&
      !/^[-*•]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim())
    ) {
      pLines.push(lines[i].trim());
      i += 1;
    }
    blocks.push(
      <p key={`p-${i}`} className="my-2 text-[14.5px] leading-[1.65] text-[#1E3328]">
        {renderInline(pLines.join(' '), citations, onCitationClick)}
      </p>
    );
  }

  return <div className="max-w-[74ch]">{blocks}</div>;
};
