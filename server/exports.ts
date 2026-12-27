import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';
import type { CitationRef } from '../shared/types.ts';

function sanitizeForStandardPdf(text: string): string {
  // Standard PDF WinAnsi fonts cannot encode Devanagari or smart symbols safely
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u20B9/g, 'Rs. ')
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x20-\x7E\n]/g, ' ');
}

function wrapText(text: string, maxChars: number): string[] {
  const result: string[] = [];
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trimEnd();
    if (!line) {
      result.push('');
      continue;
    }
    const words = line.split(/\s+/);
    let current = '';
    for (const word of words) {
      if (!current) {
        current = word;
      } else if (current.length + word.length + 1 <= maxChars) {
        current = `${current} ${word}`;
      } else {
        result.push(current);
        current = word;
      }
    }
    if (current) result.push(current);
  }
  return result;
}

export async function buildPdfExport(params: {
  title: string;
  caseTitle: string;
  contentMarkdown: string;
  citations: CitationRef[];
}): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  const fontBody = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const forest = rgb(0.106, 0.263, 0.196);
  const gold = rgb(0.612, 0.498, 0.247);
  const ink = rgb(0.075, 0.149, 0.11);
  const muted = rgb(0.32, 0.37, 0.34);

  let page = pdfDoc.addPage([595.28, 841.89]);
  let y = 785;

  const ensureSpace = (needed: number) => {
    if (y - needed < 56) {
      page = pdfDoc.addPage([595.28, 841.89]);
      y = 785;
    }
  };

  page.drawText('CASELEAF AI — LEGAL RESEARCH MEMORANDUM', {
    x: 48,
    y,
    size: 9,
    font: fontBold,
    color: gold,
  });
  y -= 24;

  for (const line of wrapText(sanitizeForStandardPdf(params.title), 62)) {
    page.drawText(line, { x: 48, y, size: 17, font: fontBold, color: forest });
    y -= 22;
  }

  page.drawText(sanitizeForStandardPdf(`Matter: ${params.caseTitle}  |  Generated: ${new Date().toISOString().slice(0, 10)}`), {
    x: 48,
    y,
    size: 9.5,
    font: fontBody,
    color: muted,
  });
  y -= 10;
  page.drawLine({ start: { x: 48, y }, end: { x: 547, y }, thickness: 1, color: gold });
  y -= 20;

  const cleanBody = sanitizeForStandardPdf(params.contentMarkdown.replace(/\*\*/g, '').replace(/^#+\s*/gm, ''));
  for (const line of wrapText(cleanBody, 86)) {
    ensureSpace(16);
    if (!line) {
      y -= 8;
      continue;
    }
    page.drawText(line, { x: 48, y, size: 10.5, font: fontBody, color: ink });
    y -= 14.5;
  }

  if (params.citations.length > 0) {
    ensureSpace(48);
    y -= 12;
    page.drawLine({ start: { x: 48, y }, end: { x: 547, y }, thickness: 0.75, color: forest });
    y -= 18;
    page.drawText('Verified Source References', { x: 48, y, size: 12, font: fontBold, color: forest });
    y -= 16;

    params.citations.forEach((cit, idx) => {
      ensureSpace(44);
      const header = sanitizeForStandardPdf(
        `[${idx + 1}] ${cit.documentTitle} (v${cit.versionNumber}, Page ${cit.pageNumber}, ${cit.clauseLabel})`
      );
      for (const hLine of wrapText(header, 82)) {
        page.drawText(hLine, { x: 48, y, size: 9.5, font: fontBold, color: ink });
        y -= 13;
      }
      const quote = sanitizeForStandardPdf(`"${cit.quote.slice(0, 260)}"`);
      for (const qLine of wrapText(quote, 86)) {
        ensureSpace(14);
        page.drawText(qLine, { x: 60, y, size: 9, font: fontBody, color: muted });
        y -= 12;
      }
      y -= 6;
    });
  }

  return Buffer.from(await pdfDoc.save());
}

export async function buildDocxExport(params: {
  title: string;
  caseTitle: string;
  contentMarkdown: string;
  citations: CitationRef[];
}): Promise<Buffer> {
  const children: Paragraph[] = [
    new Paragraph({
      children: [new TextRun({ text: 'CASELEAF AI — LEGAL RESEARCH MEMORANDUM', bold: true, size: 18, color: '806730' })],
      spacing: { after: 120 },
    }),
    new Paragraph({
      text: params.title,
      heading: HeadingLevel.TITLE,
      spacing: { after: 120 },
    }),
    new Paragraph({
      children: [
        new TextRun({
          text: `Matter: ${params.caseTitle} · Generated: ${new Date().toISOString().slice(0, 10)}`,
          color: '4A5951',
          size: 20,
        }),
      ],
      spacing: { after: 240 },
    }),
  ];

  for (const rawLine of params.contentMarkdown.split('\n')) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      children.push(new Paragraph({ text: '' }));
      continue;
    }
    if (trimmed.startsWith('#')) {
      children.push(
        new Paragraph({
          text: trimmed.replace(/^#+\s*/, ''),
          heading: HeadingLevel.HEADING_2,
          spacing: { before: 200, after: 80 },
        })
      );
    } else {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: trimmed.replace(/\*\*/g, ''), size: 22 })],
          spacing: { after: 100 },
        })
      );
    }
  }

  if (params.citations.length > 0) {
    children.push(
      new Paragraph({
        text: 'Verified Source References',
        heading: HeadingLevel.HEADING_1,
        spacing: { before: 280, after: 120 },
      })
    );
    params.citations.forEach((cit, idx) => {
      children.push(
        new Paragraph({
          children: [
            new TextRun({
              text: `[${idx + 1}] ${cit.documentTitle} (v${cit.versionNumber}, Page ${cit.pageNumber}, ${cit.clauseLabel})`,
              bold: true,
              size: 20,
            }),
          ],
          spacing: { before: 100, after: 40 },
        })
      );
      children.push(
        new Paragraph({
          children: [new TextRun({ text: `"${cit.quote}"`, italics: true, color: '4A5951', size: 19 })],
          spacing: { after: 80 },
        })
      );
    });
  }

  const doc = new Document({ sections: [{ children }] });
  return Buffer.from(await Packer.toBuffer(doc));
}
