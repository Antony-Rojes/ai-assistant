import {
  AlignmentType,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  TextRun,
} from "docx";
import PDFDocument from "pdfkit";
import type { Matter } from "./types.ts";

interface ExportRef {
  n: number;
  chunk_id: string;
  quote: string;
}

function collectExportData(matter: Matter) {
  const ws = matter.worksheet!;
  const refs: ExportRef[] = [];
  const sections = ws.sections
    .map((sec) => {
      const items = ws.sentences
        .filter((s) => s.section_id === sec.id)
        .map((s) => {
          const marks: number[] = [];
          for (const c of s.citations || []) {
            refs.push({ n: refs.length + 1, chunk_id: c.chunk_id, quote: c.quote });
            marks.push(refs.length);
          }
          return { sentence: s, marks };
        });
      return { heading: sec.heading, items };
    })
    .filter((s) => s.items.length > 0);
  return { ws, sections, refs };
}

export async function exportWorksheetDocx(matter: Matter): Promise<Buffer> {
  const { ws, sections, refs } = collectExportData(matter);
  const children: Paragraph[] = [
    new Paragraph({
      text: ws.title.toUpperCase(),
      heading: HeadingLevel.HEADING_1,
      alignment: AlignmentType.CENTER,
      spacing: { after: 160 },
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 280 },
      children: [
        new TextRun({
          text: `${matter.case_number || "Case No. pending"} · ${matter.court || "Court pending"} · Generated ${ws.generated_at}`,
          size: 18,
          color: "475569",
        }),
      ],
    }),
  ];

  for (const sec of sections) {
    children.push(
      new Paragraph({
        text: sec.heading.toUpperCase(),
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 240, after: 120 },
      })
    );
    for (const { sentence, marks } of sec.items) {
      const marker = marks.length ? " " + marks.map((n) => `[${n}]`).join("") : "";
      const tag =
        sentence.type === "missing"
          ? " (Missing)"
          : sentence.type === "template"
          ? " (Standard wording)"
          : " (Fact)";
      const approvalText = sentence.approved
        ? ` [Approved by ${sentence.approved_by || "Advocate"}]`
        : "";
      children.push(
        new Paragraph({
          spacing: { after: 100 },
          children: [
            new TextRun({ text: sentence.text + marker, size: 22 }),
            new TextRun({ text: tag + approvalText, size: 16, color: "64748B", italics: true }),
          ],
        })
      );
    }
  }

  // Advocate Approval Block
  children.push(
    new Paragraph({
      text: "SIGNING ADVOCATE APPROVAL",
      heading: HeadingLevel.HEADING_2,
      spacing: { before: 320, after: 120 },
    }),
    new Paragraph({
      spacing: { after: 80 },
      children: [
        new TextRun({
          text: `Status: Approved for filing · Approved by: ${ws.approval.approved_by_name || "Signing Advocate"} · Date: ${ws.approval.approved_at || ""}`,
          size: 20,
          bold: true,
        }),
      ],
    })
  );
  if (ws.approval.approval_note) {
    children.push(
      new Paragraph({
        spacing: { after: 120 },
        children: [new TextRun({ text: `Note: ${ws.approval.approval_note}`, size: 18, color: "334155" })],
      })
    );
  }

  // Short Source Schedule
  if (refs.length) {
    children.push(
      new Paragraph({
        text: "SOURCE LIST",
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 280, after: 120 },
      })
    );
    for (const r of refs) {
      children.push(
        new Paragraph({
          spacing: { after: 80 },
          children: [
            new TextRun({ text: `[${r.n}] ${r.chunk_id}: `, bold: true, size: 18 }),
            new TextRun({ text: `"${r.quote}"`, italics: true, size: 18, color: "334155" }),
          ],
        })
      );
    }
  }

  const doc = new Document({ sections: [{ children }] });
  return await Packer.toBuffer(doc);
}

export async function exportWorksheetPdf(matter: Matter): Promise<Buffer> {
  const { ws, sections, refs } = collectExportData(matter);
  return await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ margin: 54, size: "A4" });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    doc.fontSize(15).font("Helvetica-Bold").text(ws.title.toUpperCase(), { align: "center" });
    doc.moveDown(0.3);
    doc
      .fontSize(9)
      .font("Helvetica")
      .fillColor("#475569")
      .text(
        `${matter.case_number || "Case No. pending"}  |  ${matter.court || "Court pending"}  |  Generated ${ws.generated_at}`,
        { align: "center" }
      );
    doc.moveDown(1.2);
    doc.fillColor("#0f172a");

    for (const sec of sections) {
      doc.fontSize(11).font("Helvetica-Bold").fillColor("#143a52").text(sec.heading.toUpperCase());
      doc.moveDown(0.3);
      for (const { sentence, marks } of sec.items) {
        const marker = marks.length ? " " + marks.map((n) => `[${n}]`).join("") : "";
        const meta =
          sentence.type === "missing"
            ? "Missing"
            : sentence.type === "template"
            ? "Standard wording"
            : "Fact";
        const approved = sentence.approved ? ` · Approved (${sentence.approved_by || "Advocate"})` : "";
        doc.fontSize(10).font("Times-Roman").fillColor("#0f172a").text(sentence.text + marker, { lineGap: 2 });
        doc.fontSize(7.5).font("Helvetica-Oblique").fillColor("#64748b").text(`${meta}${approved}`);
        doc.moveDown(0.35);
      }
      doc.moveDown(0.5);
    }

    doc.moveDown(0.5);
    doc.moveTo(54, doc.y).lineTo(541, doc.y).strokeColor("#cbd5e1").stroke();
    doc.moveDown(0.6);
    doc.fontSize(10).font("Helvetica-Bold").fillColor("#143a52").text("SIGNING ADVOCATE APPROVAL");
    doc.moveDown(0.2);
    doc
      .fontSize(9)
      .font("Helvetica")
      .fillColor("#0f172a")
      .text(
        `Status: Approved for filing   |   Approved by: ${ws.approval.approved_by_name || "Signing Advocate"}   |   Date: ${ws.approval.approved_at || ""}`
      );
    if (ws.approval.approval_note) {
      doc.fontSize(8.5).fillColor("#334155").text(`Note: ${ws.approval.approval_note}`);
    }

    if (refs.length) {
      doc.moveDown(0.9);
      doc.fontSize(10).font("Helvetica-Bold").fillColor("#143a52").text("SOURCE LIST");
      doc.moveDown(0.3);
      for (const r of refs) {
        doc
          .fontSize(8)
          .font("Helvetica-Bold")
          .fillColor("#0f172a")
          .text(`[${r.n}] ${r.chunk_id}: `, { continued: true })
          .font("Times-Italic")
          .fillColor("#334155")
          .text(`"${r.quote}"`);
        doc.moveDown(0.2);
      }
    }

    doc.end();
  });
}
