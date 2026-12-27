import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { DocType, SourceKind } from '../shared/types.ts';

export interface SampleDocumentBlueprint {
  key: string;
  title: string;
  docType: DocType;
  sourceKind: SourceKind;
  filename: string;
  mimeType: string;
  documentDate: string;
  tags: string[];
  pages: Array<{
    pageNumber: number;
    text: string;
    extractionMethod?: 'native' | 'gemini_vision' | 'hybrid' | 'spreadsheet' | 'web' | 'transcript';
    startTimestampSec?: number;
    endTimestampSec?: number;
  }>;
  sourceUrl?: string;
}

export const SAMPLE_CASE_BLUEPRINT = {
  title: 'Mehta Agro Logistics Pvt. Ltd. v. Deccan Cold Chain LLP',
  matterNumber: 'COMM/ARB/2026/114',
  jurisdiction: 'India (Maharashtra)',
  courtOrForum: 'High Court of Judicature at Bombay — Commercial Division (Fictional Sample)',
  description:
    'Fictional sample dispute involving cold-storage facility downtime, conflicting force majeure notice windows (48 hrs vs 72 hrs), an unsigned addendum, an illegible power surcharge, and a missing Bay 4 pallet rate.',
};

export const SAMPLE_DOCUMENTS: SampleDocumentBlueprint[] = [
  {
    key: 'master_agreement',
    title: 'Master Cold-Storage Services Agreement (Draft v3)',
    docType: 'agreement',
    sourceKind: 'sample',
    filename: 'Mehta_Deccan_Master_Agreement_v3.pdf',
    mimeType: 'application/pdf',
    documentDate: '2025-11-12',
    tags: ['Agreement', 'Draft', 'Force Majeure', 'Sample'],
    pages: [
      {
        pageNumber: 1,
        text: [
          'DRAFT - SUBJECT TO COUNSEL REVIEW',
          'MASTER COLD-STORAGE SERVICES AGREEMENT (VERSION 3)',
          'Dated: 12 November 2025 | Governing Law: India | Venue: Pune, Maharashtra',
          '',
          'Parties: Mehta Agro Logistics Pvt. Ltd. ("Client") and Deccan Cold Chain LLP ("Operator").',
          '',
          'Clause 3.1 Base Storage Fee (Mandatory Obligation)',
          'Client shall pay a base storage fee of Rs. 18,50,000 per month for temperature-controlled storage in Bays 1 through 3 (minus 18 deg C to minus 20 deg C). Invoices are payable within 21 calendar days of receipt.',
          '',
          'Clause 3.4 Optional Blast-Freezing Service',
          'Upon separate written work order signed by both parties, Operator may provide optional rapid blast-freezing services. Unless separately ordered in writing, Client has no obligation to purchase blast-freezing.',
        ].join('\n'),
      },
      {
        pageNumber: 2,
        text: [
          'DRAFT - SUBJECT TO COUNSEL REVIEW',
          'Clause 11.2 Force Majeure Notice Window',
          'Neither party shall be liable for failure to perform obligations due to grid collapse, floods, or statutory orders beyond reasonable control. Provided that the affected party must issue written notice within 48 hours of the onset of the event describing the operational impact and mitigation steps.',
          '',
          'Clause 11.3 Exception for Deferred Maintenance',
          'Provided however that failure of on-site backup diesel generators caused by deferred maintenance or fuel shortage shall not qualify as a Force Majeure event.',
          '',
          'Clause 14.1 Termination for Convenience',
          'Either party may terminate this Agreement without cause upon 90 days prior written notice. Accrued payment obligations prior to termination date remain payable.',
        ].join('\n'),
      },
      {
        pageNumber: 3,
        text: [
          'DRAFT - SUBJECT TO COUNSEL REVIEW',
          'Clause 16.1 Governing Law & Dispute Resolution',
          'This Agreement shall be governed by the laws of India, including the Indian Contract Act, 1872 and the Arbitration and Conciliation Act, 1996. Seat of arbitration: Mumbai, Maharashtra.',
          '',
          'IN WITNESS WHEREOF the parties have left this draft unexecuted pending final pricing review:',
          'For Mehta Agro Logistics Pvt. Ltd. — Signature: ____________  Date: ____________',
          'For Deccan Cold Chain LLP — Signature: ____________  Date: ____________',
        ].join('\n'),
      },
    ],
  },
  {
    key: 'scanned_addendum',
    title: 'Scanned Addendum No. 2 — Rate Revision & Power Outage',
    docType: 'scan',
    sourceKind: 'sample',
    filename: 'Scanned_Addendum_02_Noisy.pdf',
    mimeType: 'application/pdf',
    documentDate: '2026-02-14',
    tags: ['Scanned', 'OCR Review', 'Contradiction', 'Addendum'],
    pages: [
      {
        pageNumber: 1,
        text: [
          'INTERNAL COPY',
          '[digitally stamp noise 049382]',
          'ADDENDUM NO. 2 TO MASTER AGREEMENT (SCANNED COPY)',
          'Date stamp: 14 February 2026 [smudged seal]',
          '~~*~~*~~',
          'Clause 11.2 Amendment (Proposed Revision)',
          'Proposed change: Force Majeure written notice period shall be extended from 48 hours to 72 hours. This contradicts the unamended Draft v3 requirement of 48 hours.',
          '',
          'Clause 4.2 Power Surcharge & Optional Bay 4 Allocation',
          'During peak tariff months, an auxiliary cold-room power surcharge of Rs. [illegible] / kWh may apply subject to monthly meter logs. Optional pallet allocation in Bay 4 shall be billed at the agreed schedule rate — NOTE: Schedule B pricing page missing from scan.',
          '',
          'Authorized Signatory (Mehta Agro): [blank / unsigned]',
          'Authorized Signatory (Deccan Cold Chain): [unclear partial mark — not a verified signature]',
        ].join('\n'),
      },
    ],
  },
  {
    key: 'invoice_annexure',
    title: 'Annexure C — Invoice DC-2026-041 & Counsel Note',
    docType: 'case_record',
    sourceKind: 'sample',
    filename: 'Annexure_C_Invoice_and_Notes.pdf',
    mimeType: 'application/pdf',
    documentDate: '2026-03-29',
    tags: ['Invoice', 'Allegation', 'Missing Price', 'Contradiction'],
    pages: [
      {
        pageNumber: 1,
        text: [
          'ANNEXURE C — DISPUTED INVOICE DC-2026-041 (ALLEGED DUES)',
          'Date: 29 March 2026',
          '',
          'Deccan Cold Chain LLP alleges total unpaid dues of Rs. 24,10,000 for March 2026:',
          '1. Base Storage Fee (Bays 1-3): Rs. 18,50,000',
          '2. Disputed Power Surcharge Claim: Rs. 5,60,000 (basis not verified against meter logs)',
          '3. Bay 4 Emergency Pallet Storage (42 pallets): [missing unit price — Schedule B omitted]',
          '',
          'Target Proposal Note: Deccan proposes waiving Rs. 1,50,000 as a goodwill settlement target if Mehta pays within 10 days. This is a proposal only, not a binding waiver.',
        ].join('\n'),
      },
      {
        pageNumber: 2,
        text: [
          'INTERNAL CORRESPONDENCE & CONTRADICTORY STATEMENT LOG',
          'Email dated 24 March 2026 (Deccan Operations): Alleges that Addendum No. 2 was signed on 14 February 2026 and extends Force Majeure notice to 72 hours.',
          '',
          'Counsel File Note dated 27 March 2026 (Mehta Legal Team): Records that no signed counterpart of Addendum No. 2 was ever received. Mehta denies liability for the Rs. 5,60,000 surcharge and alleges spoilage losses on 18 March 2026 due to a 14-hour backup generator failure.',
          '',
          'Important: The 18 March 2026 notice email from Deccan was sent 58 hours after the outage began — timely only if the disputed 72-hour addendum applies, late if the 48-hour Draft v3 window applies.',
        ].join('\n'),
      },
    ],
  },
  {
    key: 'contract_act',
    title: 'Indian Contract Act, 1872 — Sections 56, 73 & 74',
    docType: 'legislation',
    sourceKind: 'sample',
    filename: 'Indian_Contract_Act_1872_Excerpts.pdf',
    mimeType: 'application/pdf',
    documentDate: '1872-09-01',
    tags: ['Legislation', 'India', 'Student Reference', 'Damages'],
    pages: [
      {
        pageNumber: 1,
        text: [
          'THE INDIAN CONTRACT ACT, 1872 (EXCERPT FOR RESEARCH & STUDY)',
          '',
          'Section 56 — Agreement to do impossible act',
          'A contract to do an act which, after the contract is made, becomes impossible, or, by reason of some event which the promisor could not prevent, unlawful, becomes void when the act becomes impossible or unlawful. Provided that mere commercial hardship or increased tariff does not ordinarily render performance impossible.',
          '',
          'Section 73 — Compensation for loss or damage caused by breach of contract',
          'When a contract has been broken, the party who suffers by such breach is entitled to receive compensation for any loss or damage caused to him which naturally arose in the usual course of things from such breach. Remote or indirect loss is not recoverable.',
          '',
          'Section 74 — Compensation for breach where penalty stipulated for',
          'When a contract has been broken, if a sum is named in the contract as the amount to be paid in case of such breach, the party complaining of the breach is entitled to receive reasonable compensation not exceeding the amount so named.',
        ].join('\n'),
      },
    ],
  },
  {
    key: 'briefing_transcript',
    title: 'Client Briefing Call — Pune Warehouse Manager (Transcript)',
    docType: 'media_transcript',
    sourceKind: 'media',
    filename: 'Briefing_Call_2026_03_20.txt',
    mimeType: 'text/plain',
    documentDate: '2026-03-20',
    tags: ['Transcript', 'Audio', 'Timeline', 'Witness'],
    pages: [
      {
        pageNumber: 1,
        extractionMethod: 'transcript',
        startTimestampSec: 0,
        endTimestampSec: 42,
        text: '[00:00 - 00:42] Warehouse Manager (Mehta Agro): On 18 March 2026 at approximately 02:15 IST, grid power dropped across Chakan Industrial Zone. We expected Deccan Cold Chain backup diesel generators to take over within 5 minutes.',
      },
      {
        pageNumber: 2,
        extractionMethod: 'transcript',
        startTimestampSec: 43,
        endTimestampSec: 88,
        text: '[00:43 - 01:28] Warehouse Manager (Mehta Agro): The backup generator ran for only 20 minutes and shut down. On-site staff stated the fuel filter had not been serviced since November 2025. Total outage lasted 14 hours until 16:15 IST.',
      },
      {
        pageNumber: 3,
        extractionMethod: 'transcript',
        startTimestampSec: 89,
        endTimestampSec: 135,
        text: '[01:29 - 02:15] Warehouse Manager (Mehta Agro): Deccan first emailed us an outage notice on 20 March 2026 at 12:15 IST — roughly 58 hours after power dropped. I never saw any signed Addendum No. 2 changing the notice window.',
      },
    ],
  },
  {
    key: 'web_reference',
    title: 'Web Snapshot — Commercial Courts Act Pre-Institution Mediation Note',
    docType: 'web_snapshot',
    sourceKind: 'web',
    filename: 'Commercial_Courts_Mediation_Snapshot.txt',
    mimeType: 'text/plain',
    documentDate: '2026-01-10',
    sourceUrl: 'https://legislative.gov.in/commercial-courts-act-note-sample',
    tags: ['Web Snapshot', 'Procedure', 'India'],
    pages: [
      {
        pageNumber: 1,
        extractionMethod: 'web',
        text: 'Section 12A — Pre-Institution Mediation and Settlement (Commercial Courts Act, 2015, India)\nA suit which does not contemplate any urgent interim relief under this Act shall not be instituted unless the plaintiff exhausts the remedy of pre-institution mediation in accordance with such manner and procedure as prescribed by rules. Notice of limitation exclusion applies during mediation period.',
      },
    ],
  },
];

export async function generatePdfBufferFromPages(title: string, pages: Array<{ pageNumber: number; text: string }>): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const forest = rgb(0.106, 0.263, 0.196);
  const ink = rgb(0.075, 0.149, 0.11);
  const muted = rgb(0.38, 0.43, 0.4);

  for (const p of pages) {
    const page = pdfDoc.addPage([595.28, 841.89]);
    let y = 788;

    page.drawText(`${title.slice(0, 74)}  —  Page ${p.pageNumber}`, {
      x: 48,
      y,
      size: 9,
      font: fontBold,
      color: forest,
    });
    y -= 10;
    page.drawLine({ start: { x: 48, y }, end: { x: 547, y }, thickness: 0.7, color: forest });
    y -= 26;

    const clean = p.text.replace(/[^\x20-\x7E\n]/g, ' ');
    for (const rawLine of clean.split('\n')) {
      const words = rawLine.trim().split(/\s+/).filter(Boolean);
      if (words.length === 0) {
        y -= 10;
        continue;
      }
      let current = '';
      const isHeading = /^(clause|section|draft|master|addendum|annexure|internal|in witness|the indian)/i.test(rawLine.trim());
      for (const word of words) {
        if (!current) current = word;
        else if (current.length + word.length + 1 <= 78) current = `${current} ${word}`;
        else {
          if (y < 60) break;
          page.drawText(current, {
            x: 48,
            y,
            size: isHeading ? 10.5 : 10,
            font: isHeading ? fontBold : font,
            color: isHeading ? forest : ink,
          });
          y -= 15.5;
          current = word;
        }
      }
      if (current && y >= 60) {
        page.drawText(current, {
          x: 48,
          y,
          size: isHeading ? 10.5 : 10,
          font: isHeading ? fontBold : font,
          color: isHeading ? forest : ink,
        });
        y -= 16;
      }
    }

    page.drawText('Fictional sample document created for Caseleaf AI research verification.', {
      x: 48,
      y: 34,
      size: 8,
      font,
      color: muted,
    });
  }

  return Buffer.from(await pdfDoc.save());
}
