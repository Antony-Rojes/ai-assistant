import * as config from "./config.ts";
import { resolveFilingType, type DraftType } from "./filingTypes.ts";
import * as geminiClient from "./geminiClient.ts";
import { CONTRADICTION_PROMPT } from "./prompts.ts";
import { nowIso } from "./store.ts";
import type {
  CaseDocument,
  Chunk,
  ContradictionItem,
  ContradictionReport,
  ContradictionSide,
  MissingFieldEntry,
  MissingFieldSource,
  ReadinessReport,
} from "./types.ts";

const MAX_PROMPT_CHARS = 400_000;

interface FieldSpec {
  id: string;
  label: string;
  pattern: RegExp;
  importance: "required" | "recommended";
  hints: string[];
}

// Launch focus: bail application readiness gate only.
export const BAIL_FIELDS: FieldSpec[] = [
  { id: "court", label: "Court", pattern: /^court/, importance: "required", hints: ["court", "magistrate", "judge"] },
  { id: "fir_number", label: "FIR / Case number", pattern: /^(case|fir|crime)_?(no|num)/, importance: "required", hints: ["fir no", "f.i.r", "case no"] },
  { id: "sections_of_law", label: "Sections of law", pattern: /section/, importance: "required", hints: ["u/s", "section", "sections"] },
  { id: "accused_names", label: "Accused", pattern: /^accused(_\d+)?_name$/, importance: "required", hints: ["accused"] },
  { id: "custody_status", label: "Custody / arrest status", pattern: /arrest|custody|surrender|remand/, importance: "required", hints: ["arrest", "arrested", "custody", "remand", "surrender"] },
  { id: "previous_bail", label: "Previous bail", pattern: /(previous|prior|earlier)_bail|bail_order/, importance: "required", hints: ["previous bail", "earlier bail", "rejected"] },
  { id: "police_station", label: "Police station", pattern: /police_station/, importance: "recommended", hints: ["p.s.", "police station"] },
  { id: "district", label: "District", pattern: /^district/, importance: "recommended", hints: ["district"] },
  { id: "complainant", label: "Complainant", pattern: /complainant|informant/, importance: "recommended", hints: ["complainant", "informant"] },
  { id: "accused_addresses", label: "Accused address", pattern: /^accused(_\d+)?_address/, importance: "recommended", hints: ["resident", "residing", "address"] },
  { id: "date_of_incident", label: "Date of incident", pattern: /(incident|occurrence|offence)_date|date_of_(incident|occurrence|offence)/, importance: "recommended", hints: ["incident", "occurrence"] },
  { id: "date_of_fir", label: "Date of FIR", pattern: /fir_date|date_of_fir/, importance: "recommended", hints: ["date of fir", "lodged", "registered"] },
  { id: "advocate", label: "Advocate for accused", pattern: /advocate|counsel/, importance: "recommended", hints: ["advocate", "counsel"] },
];

const SINGLE_VALUED = new Set([
  "court", "district", "police_station", "case_number", "case_no", "fir_number", "fir_no",
  "sections_of_law", "complainant_name", "date_of_incident", "date_of_fir", "date_of_arrest",
  "judge_name", "order_date",
]);

const STOPWORDS = new Set([
  "the", "of", "at", "in", "and", "ld", "learned", "hon", "ble", "honble", "smt", "sri", "shri",
  "mr", "mrs", "ms", "dr", "u", "s", "us", "ps", "p", "police", "station", "i", "c", "ipc",
  "no", "section", "sections", "sec", "court",
]);

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

function canon(text: string): string {
  return (text || "")
    .replace(/\u00a0/g, " ")
    .replace(/[\u2018\u2019\u201b`]/g, "'")
    .replace(/[\u201c\u201d\u201f]/g, '"')
    .replace(/[\u2010-\u2015]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function isBlank(value: string): boolean {
  const v = String(value || "").trim().toUpperCase();
  return v === "" || v === "BLANK";
}

function docOf(chunkId: string): string {
  return chunkId.split("-")[0];
}

function valueSignature(
  key: string,
  value: string
): { kind: "date"; tuple: string } | { kind: "words"; set: Set<string> } {
  const text = String(value).toLowerCase();
  if (key.includes("date")) {
    let m = text.match(/(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/);
    if (m) {
      const d = parseInt(m[1], 10);
      const mo = parseInt(m[2], 10);
      let y = parseInt(m[3], 10);
      if (y < 100) y += 2000;
      return { kind: "date", tuple: `${y}-${mo}-${d}` };
    }
    m = text.match(/(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3})[a-z]*,?\s+(\d{4})/);
    if (m && MONTHS[m[2]]) {
      return {
        kind: "date",
        tuple: `${parseInt(m[3], 10)}-${MONTHS[m[2]]}-${parseInt(m[1], 10)}`,
      };
    }
  }
  const words = new Set(
    (text.match(/[a-z0-9]+/g) || []).filter((w) => !STOPWORDS.has(w))
  );
  return { kind: "words", set: words };
}

function isSubset(a: Set<string>, b: Set<string>): boolean {
  for (const x of a) if (!b.has(x)) return false;
  return true;
}

function overlap(a: string, b: string): boolean {
  const ca = canon(a);
  const cb = canon(b);
  return Boolean(ca && cb) && (ca.includes(cb) || cb.includes(ca));
}

function sameConflict(x: ContradictionItem, y: ContradictionItem): boolean {
  return x.sides.every((sx) =>
    y.sides.some((sy) => sx.chunk_id === sy.chunk_id && overlap(sx.quote, sy.quote))
  );
}

function locateQuote(
  quote: string,
  chunkId: string,
  byId: Map<string, Chunk>,
  chunks: Chunk[]
): Chunk | null {
  const q = canon(quote);
  if (q.replace(/ /g, "").length < 5 || q.length > 400) return null;
  const claimed = byId.get(chunkId);
  if (claimed && canon(claimed.text).includes(q)) return claimed;
  for (const c of chunks) {
    if (canon(c.text).includes(q)) return c;
  }
  return null;
}

function ruleContradictions(documents: CaseDocument[]): ContradictionItem[] {
  const docName = new Map(documents.map((d) => [d.doc_id, d.filename]));
  const groups = new Map<
    string,
    Array<{ docId: string; value: string; chunkId: string; quote: string }>
  >();

  for (const d of documents) {
    for (const [key, fact] of Object.entries(d.facts)) {
      const base = key.replace(/_\d+$/, "");
      if (SINGLE_VALUED.has(base) && !isBlank(fact.value)) {
        const list = groups.get(base) || [];
        list.push({
          docId: d.doc_id,
          value: fact.value,
          chunkId: fact.chunk_id,
          quote: fact.quote,
        });
        groups.set(base, list);
      }
    }
  }

  const found: ContradictionItem[] = [];
  for (const [base, items] of groups.entries()) {
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i];
        const b = items[j];
        if (a.docId === b.docId) continue;
        const sigA = valueSignature(base, a.value);
        const sigB = valueSignature(base, b.value);
        if (sigA.kind === "date" && sigB.kind === "date") {
          if (sigA.tuple === sigB.tuple) continue;
        } else if (sigA.kind === "words" && sigB.kind === "words") {
          if (isSubset(sigA.set, sigB.set) && isSubset(sigB.set, sigA.set)) continue;
          const partial = isSubset(sigA.set, sigB.set) || isSubset(sigB.set, sigA.set);
          if (partial && base !== "sections_of_law") continue;
          if (partial) {
            found.push({
              id: "",
              scope: "cross-document",
              topic: base.replace(/_/g, " "),
              explanation: "One document lists fewer sections than the other.",
              severity: "low",
              detected_by: "rule",
              sides: [
                { doc_id: a.docId, filename: docName.get(a.docId), chunk_id: a.chunkId, quote: a.quote, value: a.value },
                { doc_id: b.docId, filename: docName.get(b.docId), chunk_id: b.chunkId, quote: b.quote, value: b.value },
              ],
            });
            continue;
          }
        }
        found.push({
          id: "",
          scope: "cross-document",
          topic: base.replace(/_/g, " "),
          explanation: `Documents state different values (${a.value} vs ${b.value}).`,
          severity: "high",
          detected_by: "rule",
          sides: [
            { doc_id: a.docId, filename: docName.get(a.docId), chunk_id: a.chunkId, quote: a.quote, value: a.value },
            { doc_id: b.docId, filename: docName.get(b.docId), chunk_id: b.chunkId, quote: b.quote, value: b.value },
          ],
        });
      }
    }
  }
  return found;
}

async function geminiContradictions(
  documents: CaseDocument[]
): Promise<{ kept: ContradictionItem[]; dropped: number }> {
  const docName = new Map(documents.map((d) => [d.doc_id, d.filename]));
  const chunks = documents.flatMap((d) => d.chunks);
  const byId = new Map(chunks.map((c) => [c.chunk_id, c]));

  const parts: string[] = [];
  for (const d of documents) {
    parts.push(`=== ${d.doc_id} (${d.document_type}, ${d.filename}) ===`);
    for (const c of d.chunks) parts.push(`[${c.chunk_id}] ${c.text}`);
  }
  const text = parts.join("\n").slice(0, MAX_PROMPT_CHARS);

  const raw = await geminiClient.generateJson(CONTRADICTION_PROMPT + text);
  const proposed = Array.isArray(raw?.contradictions) ? raw.contradictions : [];

  const kept: ContradictionItem[] = [];
  let dropped = 0;

  for (const item of proposed) {
    const sides: ContradictionSide[] = [];
    const seen = new Set<string>();
    for (const side of Array.isArray(item?.sides) ? item.sides : []) {
      const quote = String(side?.quote || "").trim();
      const chunk = locateQuote(quote, String(side?.chunk_id || ""), byId, chunks);
      const key = `${chunk?.chunk_id}::${canon(quote)}`;
      if (chunk && !seen.has(key)) {
        seen.add(key);
        const did = docOf(chunk.chunk_id);
        sides.push({
          doc_id: did,
          filename: docName.get(did),
          chunk_id: chunk.chunk_id,
          quote,
        });
      }
    }
    const distinctQuotes = new Set(sides.map((s) => canon(s.quote)));
    if (sides.length < 2 || distinctQuotes.size < 2) {
      dropped += 1;
      continue;
    }
    const sev = String(item?.severity || "medium").toLowerCase();
    const docSet = new Set(sides.map((s) => s.doc_id));
    kept.push({
      id: "",
      scope: docSet.size > 1 ? "cross-document" : "within-document",
      topic: String(item?.topic || "conflict").slice(0, 80),
      explanation: String(item?.explanation || "").slice(0, 300),
      severity: sev === "high" || sev === "medium" || sev === "low" ? sev : "medium",
      detected_by: "gemini",
      sides,
    });
  }
  return { kept, dropped };
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function possibleMentions(
  documents: CaseDocument[],
  hints: string[],
  limit = 3
): Array<{ chunk_id: string; text: string }> {
  const out: Array<{ chunk_id: string; text: string }> = [];
  const regexes = hints.map((h) => new RegExp(`(?<!\\w)${escapeRegExp(h)}(?!\\w)`, "i"));
  for (const c of documents.flatMap((d) => d.chunks)) {
    if (regexes.some((re) => re.test(c.text))) {
      out.push({ chunk_id: c.chunk_id, text: c.text.slice(0, 200) });
      if (out.length >= limit) break;
    }
  }
  return out;
}

export async function runBailReadiness(
  documents: CaseDocument[],
  skipGemini = false,
  draftType: DraftType | string = "bail_application"
): Promise<ReadinessReport> {
  if (!documents.length) {
    throw new Error("Upload at least one PDF document to this matter first.");
  }
  const spec = resolveFilingType(draftType);
  const docIds = documents.map((d) => d.doc_id);
  const stamp = nowIso();

  const items = ruleContradictions(documents);
  const contradictions: ContradictionReport = {
    checked_by: ["rule"],
    gemini_error: null,
    dropped_unverified: 0,
    items,
    analyzed_at: stamp,
    doc_ids: docIds,
  };

  const hasKey = Boolean(process.env.GEMINI_API_KEY || config.GEMINI_API_KEY);
  if (!skipGemini && hasKey) {
    try {
      const { kept, dropped } = await geminiContradictions(documents);
      contradictions.dropped_unverified = dropped;
      contradictions.checked_by.push("gemini");
      const existing = [...items];
      for (const it of kept) {
        const match = existing.find((r) => sameConflict(it, r) || sameConflict(r, it));
        if (match) match.detected_by = "rule+gemini";
        else items.push(it);
      }
    } catch (err) {
      contradictions.gemini_error =
        (err instanceof Error ? err.message : String(err)).slice(0, 240);
    }
  }

  const order = { high: 0, medium: 1, low: 2 };
  items.sort((a, b) => order[a.severity] - order[b.severity]);
  items.forEach((it, idx) => {
    it.id = `c${idx + 1}`;
    const docSet = new Set(it.sides.map((s) => s.doc_id));
    it.scope = docSet.size > 1 ? "cross-document" : "within-document";
  });

  const conflictSides = items.flatMap((it) =>
    it.sides.map((s) => ({ side: s, severity: it.severity }))
  );

  const fields: MissingFieldEntry[] = [];
  const questions: string[] = [];

  for (const field of spec.fields) {
    const allSources: MissingFieldSource[] = [];
    for (const d of documents) {
      for (const [key, f] of Object.entries(d.facts)) {
        if (field.pattern.test(key)) {
          allSources.push({
            doc_id: d.doc_id,
            key,
            value: f.value,
            chunk_id: f.chunk_id,
            quote: f.quote,
          });
        }
      }
    }
    const filled = allSources.filter((s) => !isBlank(s.value));

    let status: MissingFieldEntry["status"];
    let confidence: MissingFieldEntry["confidence"];
    let reason: string;
    let sources: MissingFieldSource[];

    if (filled.length) {
      status = "found";
      const docSet = new Set(filled.map((s) => s.doc_id));
      const hit = new Set<string>();
      for (const src of filled) {
        for (const { side, severity } of conflictSides) {
          if (src.chunk_id === side.chunk_id && overlap(src.quote, side.quote)) {
            hit.add(severity);
          }
        }
      }
      if (hit.has("high") || hit.has("medium")) {
        confidence = "low";
        reason = "Conflicting values across uploaded papers";
      } else if (hit.size > 0) {
        confidence = "medium";
        reason = "Sources partly differ";
      } else if (docSet.size > 1) {
        confidence = "high";
        reason = `Confirmed in ${docSet.size} documents`;
      } else {
        confidence = "medium";
        reason = "Quoted in one document only";
      }
      sources = filled;
    } else if (allSources.length) {
      status = "blank";
      confidence = "none";
      reason = "Left blank in the source document";
      sources = allSources;
    } else {
      status = "missing";
      confidence = "none";
      reason = "Not found in any uploaded document";
      sources = [];
    }

    const entry: MissingFieldEntry = {
      id: field.id,
      label: field.label,
      importance: field.importance,
      status,
      confidence,
      reason,
      sources,
    };
    if (status === "missing") {
      entry.possible_mentions = possibleMentions(documents, field.hints);
    }
    if (status !== "found" && field.importance === "required") {
      questions.push(`Provide ${field.label.toLowerCase()} before filing.`);
    }
    fields.push(entry);
  }

  for (const it of items) {
    if (it.severity === "high") {
      const refs = it.sides.map((s) => s.chunk_id).join(" vs ");
      questions.push(`Resolve conflict on ${it.topic} (${refs}).`);
    }
  }

  const required = fields.filter((f) => f.importance === "required");
  const requiredFound = required.filter((f) => f.status === "found").length;
  const highConflicts = items.filter((it) => it.severity === "high").length;
  const readyForDraft = requiredFound === required.length && highConflicts === 0;

  return {
    draft_type: spec.id,
    label: spec.label,
    readiness: {
      required_total: required.length,
      required_found: requiredFound,
      percent: required.length ? Math.round((100 * requiredFound) / required.length) : 100,
      ready_for_draft: readyForDraft,
      status: readyForDraft
        ? "All required fields verified with no high-severity conflicts."
        : "Worksheet unlocked with gaps marked [information needed] and conflicts flagged.",
    },
    fields,
    questions,
    unverified_extractions: documents
      .filter((d) => d.unverified_facts.length > 0)
      .map((d) => ({ doc_id: d.doc_id, keys: d.unverified_facts })),
    contradictions,
    analyzed_at: stamp,
    doc_ids: docIds,
  };
}
