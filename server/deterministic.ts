import { nowIso, makeId } from "./store.ts";
import type {
  CaseDocument,
  Chunk,
  EventChain,
  EventChainsReport,
  EventStep,
  Fact,
  ReadinessReport,
} from "./types.ts";

function findLine(chunks: Chunk[], regex: RegExp): { chunk: Chunk; match: RegExpMatchArray; quote: string } | null {
  for (const c of chunks) {
    const m = c.text.match(regex);
    if (m) {
      const idx = m.index ?? 0;
      const start = Math.max(0, c.text.lastIndexOf(".", idx - 1) + 1);
      let end = c.text.indexOf(".", idx + m[0].length);
      if (end === -1) end = c.text.length;
      else end += 1;
      const sentence = c.text.slice(start, end).trim();
      const quote =
        sentence.length <= 200 && sentence.length >= 8
          ? sentence
          : c.text.slice(Math.max(0, idx - 20), Math.min(c.text.length, idx + m[0].length + 60)).trim();
      return { chunk: c, match: m, quote: quote.slice(0, 200) };
    }
  }
  return null;
}

/**
 * Deterministic quote-verified fact extraction from legal PDF chunks.
 * Every stored fact carries a verbatim quote that actually exists inside the referenced chunk.
 */
export function extractFactsDeterministic(chunks: Chunk[]): {
  documentType: string;
  facts: Record<string, Fact>;
  dropped: string[];
} {
  const joined = chunks.map((c) => c.text).join(" ").toLowerCase();
  let documentType = "other";
  if (joined.includes("first information report")) documentType = "FIR";
  else if (joined.includes("arrest memo")) documentType = "arrest memo";
  else if (joined.includes("remand report")) documentType = "remand report";
  else if (joined.includes("bail application") || joined.includes("surrender")) documentType = "petition";
  else if (joined.includes("witness")) documentType = "witness statement";
  else if (joined.includes("order") && joined.includes("court")) documentType = "order";

  const facts: Record<string, Fact> = {};
  const add = (key: string, regex: RegExp, groupIdx = 1) => {
    const hit = findLine(chunks, regex);
    if (!hit) return;
    const rawVal = (hit.match[groupIdx] ?? hit.match[0] ?? "").trim().replace(/[.;,\s]+$/, "");
    if (!rawVal || !hit.quote) return;
    // Double-check quote verbatim presence
    if (!hit.chunk.text.includes(hit.quote)) return;
    facts[key] = {
      value: rawVal,
      chunk_id: hit.chunk.chunk_id,
      quote: hit.quote,
      source_method: "parser",
    };
  };

  add("court", /(?:Before the\s+|In the Court of\s+)(Ld\.?\s*[A-Za-z .]+?(?:Magistrate|Judge|Court)(?:,\s*[A-Za-z ]+)?)/i);
  add("district", /District\s*:?\s*([A-Za-z ]+?)(?:\.|,|\s+Police)/i);
  add("police_station", /Police Station\s*:?\s*([A-Za-z0-9 .]+?P\.?S\.?)(?:[.,]|$)/i);
  add("fir_number", /F\.?I\.?R\.?\s*No\.?\s*([0-9]+\s*\/\s*[0-9]{2,4})/i);
  add("date_of_fir", /Date of FIR\s*:?\s*(\d{1,2}[./-]\d{1,2}[./-]\d{2,4})/i);
  add("sections_of_law", /(?:Acts and Sections|Sections?)\s*:?\s*((?:Sections?\s*)?\d+[A-Za-z]?(?:\s*[,/]\s*\d+[A-Za-z]?)*\s*(?:IPC|BNS|CrPC|BNSS|NDPS|POCSO))/i);
  add("date_of_incident", /Date of occurrence\s*:?\s*(\d{1,2}[./-]\d{1,2}[./-]\d{2,4})/i);
  add("date_of_arrest", /arrested on\s+(\d{1,2}[./-]\d{1,2}[./-]\d{2,4})/i);
  add("complainant_name", /Complainant\s*\/\s*Informant\s*:\s*([A-Z][a-zA-Z ]+?)(?:,|\s+son of|\s+aged)/);
  add("accused_1_name", /(?:Details of known suspect|Name of arrested person|The accused)\s*:?\s*([A-Z][a-zA-Z ]+?)(?:,|\s+son of|\s+was arrested|\s+has)/);
  add("accused_1_address", /resident\s*of\s*([0-9A-Za-z/, ]+?)(?:\.|,\s*shopkeeper)/i);
  add("custody_status", /(arrested on\s+\d{1,2}[./-]\d{1,2}[./-]\d{2,4}[^.]*|remanded to judicial custody[^.]*)/i);
  add("recovery_note", /Recovery\s*:\s*([^.]+)/i);
  add("previous_antecedents", /(has no previous criminal record[^.]*)/i);

  return { documentType, facts, dropped: [] };
}

function getFact(docs: CaseDocument[], matcher: RegExp): Array<{ doc: CaseDocument; key: string; fact: Fact }> {
  const out: Array<{ doc: CaseDocument; key: string; fact: Fact }> = [];
  for (const doc of docs) {
    for (const [key, fact] of Object.entries(doc.facts)) {
      if (matcher.test(key)) out.push({ doc, key, fact });
    }
  }
  return out;
}

/**
 * Builds deterministic Event Possibility chains from verified quotes in the matter.
 * If two documents disagree on an event date/detail (e.g. arrest date 12.03.2024 vs 13.03.2024),
 * preserves SEPARATE parallel chains rather than choosing one side.
 */
export function buildEventChains(
  docs: CaseDocument[],
  contradictions: Array<{ topic: string; sides: Array<{ chunk_id: string; quote: string; value?: string; doc_id: string }> }>
): EventChainsReport {
  const docIds = docs.map((d) => d.doc_id);
  const allFacts = docs.flatMap((d) =>
    Object.entries(d.facts).map(([key, fact]) => ({ doc: d, key, fact }))
  );

  const incident = getFact(docs, /incident|occurrence/)[0] || null;
  const firDate = getFact(docs, /date_of_fir|fir_date/)[0] || null;
  const arrests = getFact(docs, /date_of_arrest|arrest_date/);
  const custody = getFact(docs, /remand|custody/)[0] || null;
  const recovery = getFact(docs, /recovery/)[0] || null;
  const complainant = getFact(docs, /complainant/)[0] || null;
  const accused = getFact(docs, /^accused(_\d+)?_name$/)[0] || null;
  const ps = getFact(docs, /police_station/)[0] || null;
  const prevBail = getFact(docs, /previous_bail|prior_bail/)[0] || null;

  // Deduplicate arrest dates to see if papers conflict
  const uniqueArrestDates = new Map<string, { doc: CaseDocument; fact: Fact }>();
  for (const a of arrests) {
    const dateKey = a.fact.value.trim().toLowerCase().replace(/[/-]/g, ".");
    if (!uniqueArrestDates.has(dateKey)) {
      uniqueArrestDates.set(dateKey, { doc: a.doc, fact: a.fact });
    }
  }

  const arrestConflict = contradictions.find((c) => /arrest/i.test(c.topic));
  const arrestVariants =
    uniqueArrestDates.size >= 2
      ? Array.from(uniqueArrestDates.values())
      : arrestConflict && arrestConflict.sides.length >= 2
      ? arrestConflict.sides.slice(0, 2).map((s) => ({
          doc: docs.find((d) => d.doc_id === s.doc_id) || docs[0],
          fact: { value: s.value || "Conflicting date", chunk_id: s.chunk_id, quote: s.quote },
        }))
      : uniqueArrestDates.size === 1
      ? Array.from(uniqueArrestDates.values())
      : [null];

  const makeSteps = (
    arrestVariant: { doc: CaseDocument; fact: Fact } | null,
    isConflicted: boolean
  ): EventStep[] => {
    const steps: EventStep[] = [
      {
        id: makeId("stp"),
        order: 1,
        label: "Alleged incident",
        time: incident ? incident.fact.value : null,
        person: accused ? accused.fact.value : null,
        action: incident
          ? "Occurrence recorded in complaint"
          : "No quoted incident timestamp found",
        place: ps ? ps.fact.value : null,
        doc_id: incident ? incident.doc.doc_id : null,
        chunk_id: incident ? incident.fact.chunk_id : null,
        quote: incident ? incident.fact.quote : null,
        status: incident ? "quoted" : "unknown",
      },
      {
        id: makeId("stp"),
        order: 2,
        label: "FIR registered",
        time: firDate ? firDate.fact.value : null,
        person: complainant ? complainant.fact.value : null,
        action: firDate ? "FIR lodged at police station" : "FIR registration date not quoted",
        place: ps ? ps.fact.value : null,
        doc_id: firDate ? firDate.doc.doc_id : null,
        chunk_id: firDate ? firDate.fact.chunk_id : null,
        quote: firDate ? firDate.fact.quote : null,
        status: firDate ? "quoted" : "unknown",
      },
      {
        id: makeId("stp"),
        order: 3,
        label: "Arrest / apprehension",
        time: arrestVariant ? arrestVariant.fact.value : null,
        person: accused ? accused.fact.value : null,
        action: arrestVariant
          ? `Arrest date per ${arrestVariant.doc.filename}`
          : "Arrest date missing from papers",
        place: ps ? ps.fact.value : null,
        doc_id: arrestVariant ? arrestVariant.doc.doc_id : null,
        chunk_id: arrestVariant ? arrestVariant.fact.chunk_id : null,
        quote: arrestVariant ? arrestVariant.fact.quote : null,
        status: arrestVariant ? "quoted" : "unknown",
        conflict_note: isConflicted
          ? "Conflicts with another document in this matter; both chains are preserved."
          : null,
      },
      {
        id: makeId("stp"),
        order: 4,
        label: "Recovery / seizure",
        time: null,
        person: accused ? accused.fact.value : null,
        action: recovery ? recovery.fact.value : "No recovery detail quoted",
        place: null,
        doc_id: recovery ? recovery.doc.doc_id : null,
        chunk_id: recovery ? recovery.fact.chunk_id : null,
        quote: recovery ? recovery.fact.quote : null,
        status: recovery ? "quoted" : "unknown",
      },
      {
        id: makeId("stp"),
        order: 5,
        label: "Remand / custody status",
        time: null,
        person: accused ? accused.fact.value : null,
        action: custody ? custody.fact.value : "Custody status not quoted",
        place: null,
        doc_id: custody ? custody.doc.doc_id : null,
        chunk_id: custody ? custody.fact.chunk_id : null,
        quote: custody ? custody.fact.quote : null,
        status: custody ? "quoted" : "unknown",
      },
      {
        id: makeId("stp"),
        order: 6,
        label: "Previous bail history",
        time: null,
        person: accused ? accused.fact.value : null,
        action: prevBail ? prevBail.fact.value : "No previous bail order found in file",
        place: null,
        doc_id: prevBail ? prevBail.doc.doc_id : null,
        chunk_id: prevBail ? prevBail.fact.chunk_id : null,
        quote: prevBail ? prevBail.fact.quote : null,
        status: prevBail ? "quoted" : "unknown",
      },
    ];
    return steps;
  };

  const hasMultiArrest = arrestVariants.length > 1;
  const chains: EventChain[] = arrestVariants.map((variant, idx) => {
    const steps = makeSteps(variant, hasMultiArrest);
    const quoted = steps.filter((s) => s.status === "quoted").length;
    const total = steps.length;
    const label = hasMultiArrest && variant
      ? `Chain ${String.fromCharCode(65 + idx)}: Arrest per ${variant.doc.filename} (${variant.fact.value})`
      : allFacts.length
      ? "Primary Quoted Timeline"
      : "Unverified Timeline";
    return {
      id: makeId("chn"),
      title: label,
      basis: variant ? `Anchored to ${variant.doc.doc_id} (${variant.doc.filename})` : "No arrest record quoted",
      has_conflict: hasMultiArrest,
      quoted_steps: quoted,
      total_steps: total,
      quoted_pct: total ? Math.round((quoted / total) * 100) : 0,
      steps,
    };
  });

  return {
    generated_at: nowIso(),
    doc_ids: docIds,
    note: "Scores measure how many steps in each chain are directly quoted from the uploaded papers — not the likelihood of any event or legal outcome.",
    chains,
  };
}
