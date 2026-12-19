import crypto from "node:crypto";
import fs from "node:fs";
import { extractTextItems, getDocumentProxy } from "unpdf";
import * as config from "./config.ts";
import { extractFactsDeterministic } from "./deterministic.ts";
import * as geminiClient from "./geminiClient.ts";
import { FACTS_PROMPT } from "./prompts.ts";
import { nowIso } from "./store.ts";
import type { CaseDocument, Chunk, Fact } from "./types.ts";

export function fileHash(filePath: string): string {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function norm(text: string): string {
  return (text || "").replace(/\s+/g, " ").trim().toLowerCase();
}

interface TextItemLike {
  str?: string;
  x?: number;
  y?: number;
  height?: number;
  fontSize?: number;
  hasEOL?: boolean;
}

function itemsToParagraphs(rawItems: unknown[]): string[] {
  const items = rawItems as TextItemLike[];
  if (!items.length) return [];

  const paragraphs: string[] = [];
  let current: string[] = [];
  let lastY: number | null = null;
  let lastLineHeight = 12;

  for (const item of items) {
    const str = String(item.str || "");
    const y = typeof item.y === "number" ? item.y : null;
    const h = Math.max(Number(item.height || item.fontSize || 11), 6);

    if (lastY !== null && y !== null) {
      const gap = Math.abs(lastY - y);
      if (gap > Math.max(lastLineHeight, h) * 1.45 && current.length) {
        const para = current.join(" ").replace(/\s+/g, " ").trim();
        if (para) paragraphs.push(para);
        current = [];
      }
    }

    if (str.trim()) current.push(str.trim());
    if (y !== null) {
      lastY = y;
      lastLineHeight = h;
    }
    if (item.hasEOL && current.length && current.join(" ").length > 320) {
      const para = current.join(" ").replace(/\s+/g, " ").trim();
      if (para) paragraphs.push(para);
      current = [];
    }
  }

  if (current.length) {
    const para = current.join(" ").replace(/\s+/g, " ").trim();
    if (para) paragraphs.push(para);
  }
  return paragraphs;
}

export async function parsePdf(
  filePath: string,
  docId: string
): Promise<{ chunks: Chunk[]; pageCount: number; ocrPages: number[] }> {
  const buf = fs.readFileSync(filePath);
  const data = new Uint8Array(buf);
  const pdf = await getDocumentProxy(data);
  const extracted = await extractTextItems(pdf);
  const pageCount = extracted.totalPages || extracted.items.length || 0;
  const chunks: Chunk[] = [];
  const ocrPages: number[] = [];

  let needsOcr = false;
  for (let i = 0; i < extracted.items.length; i++) {
    const pageNo = i + 1;
    const paragraphs = itemsToParagraphs(extracted.items[i] || []);
    const totalChars = paragraphs.reduce((sum, p) => sum + p.length, 0);
    if (totalChars < config.OCR_MIN_CHARS) {
      needsOcr = true;
      ocrPages.push(pageNo);
      continue;
    }
    paragraphs.forEach((text, idx) => {
      chunks.push({
        chunk_id: `${docId}-p${pageNo}-para${idx + 1}`,
        page: pageNo,
        paragraph: idx + 1,
        text,
        source: "text_layer",
      });
    });
  }

  if (needsOcr && (process.env.GEMINI_API_KEY || config.GEMINI_API_KEY)) {
    try {
      const ocrText = await geminiClient.ocrDocumentPdf(buf);
      const ocrParagraphs = ocrText
        .split(/\n\s*\n/)
        .map((p) => p.replace(/\s+/g, " ").trim())
        .filter(Boolean);
      if (chunks.length === 0) {
        ocrParagraphs.forEach((text, idx) => {
          chunks.push({
            chunk_id: `${docId}-p1-para${idx + 1}`,
            page: 1,
            paragraph: idx + 1,
            text,
            source: "ocr",
          });
        });
      }
    } catch {
      // Keep text-layer chunks if OCR call fails.
    }
  }

  if (!chunks.length) {
    throw new Error("No readable text was found in this PDF.");
  }
  return { chunks, pageCount: Math.max(pageCount, 1), ocrPages };
}

async function extractFactsWithGemini(
  chunks: Chunk[]
): Promise<{ documentType: string; facts: Record<string, Fact>; dropped: string[] }> {
  const documentText = chunks.map((c) => `[${c.chunk_id}] ${c.text}`).join("\n");
  const raw = await geminiClient.generateJson(FACTS_PROMPT + documentText);

  const byId = new Map(chunks.map((c) => [c.chunk_id, c]));
  const facts: Record<string, Fact> = {};
  const dropped: string[] = [];

  for (const item of Array.isArray(raw?.facts) ? raw.facts : []) {
    const key = String(item?.key || "")
      .trim()
      .toLowerCase()
      .replace(/\W+/g, "_")
      .replace(/^_+|_+$/g, "");
    const value = item?.value;
    const quote = String(item?.quote || "");
    const claimedId = String(item?.chunk_id || "");
    if (!key || value === null || value === undefined || value === "" || quote.length < 3) {
      continue;
    }

    let verifiedId: string | null = null;
    const claimed = byId.get(claimedId);
    if (claimed && norm(claimed.text).includes(norm(quote))) {
      verifiedId = claimedId;
    } else {
      for (const c of chunks) {
        if (norm(c.text).includes(norm(quote))) {
          verifiedId = c.chunk_id;
          break;
        }
      }
    }

    if (!verifiedId) {
      dropped.push(key);
      continue;
    }

    let finalKey = key;
    let i = 2;
    while (finalKey in facts) {
      finalKey = `${key}_${i}`;
      i += 1;
    }
    facts[finalKey] = {
      value: String(value),
      chunk_id: verifiedId,
      quote,
      source_method: "gemini",
    };
  }

  return {
    documentType: String(raw?.document_type || "other"),
    facts,
    dropped,
  };
}

export async function processPdf(
  filePath: string,
  docId: string,
  filename: string,
  sha: string,
  uploadedBy: string,
  forceDeterministic = false
): Promise<CaseDocument> {
  const { chunks, pageCount, ocrPages } = await parsePdf(filePath, docId);
  let documentType = "other";
  let facts: Record<string, Fact> = {};
  let dropped: string[] = [];
  let method: "gemini" | "parser" = "parser";

  const hasKey = Boolean(process.env.GEMINI_API_KEY || config.GEMINI_API_KEY);
  if (!forceDeterministic && hasKey) {
    try {
      const res = await extractFactsWithGemini(chunks);
      documentType = res.documentType;
      facts = res.facts;
      dropped = res.dropped;
      method = "gemini";
    } catch {
      const res = extractFactsDeterministic(chunks);
      documentType = res.documentType;
      facts = res.facts;
      dropped = res.dropped;
      method = "parser";
    }
  } else {
    const res = extractFactsDeterministic(chunks);
    documentType = res.documentType;
    facts = res.facts;
    dropped = res.dropped;
    method = "parser";
  }

  return {
    doc_id: docId,
    filename,
    file_hash: sha,
    uploaded_at: nowIso(),
    uploaded_by: uploadedBy,
    page_count: pageCount,
    ocr_pages: ocrPages,
    document_type: documentType,
    chunks,
    facts,
    unverified_facts: dropped,
    extraction_method: method,
  };
}
