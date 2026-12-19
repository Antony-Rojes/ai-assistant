import { nowIso } from "./store.ts";
import type { BailFactorItem, BailFactorReport, Citation, LawText, Matter } from "./types.ts";

function findFacts(matter: Matter, keyPattern: RegExp): Array<{ value: string; citation: Citation }> {
  const hits: Array<{ value: string; citation: Citation }> = [];
  for (const doc of matter.documents) {
    for (const [key, fact] of Object.entries(doc.facts)) {
      if (keyPattern.test(key) && fact.value && fact.value.toUpperCase() !== "BLANK") {
        hits.push({
          value: fact.value,
          citation: { chunk_id: fact.chunk_id, quote: fact.quote },
        });
      }
    }
  }
  return hits;
}

function searchChunks(matter: Matter, re: RegExp, limit = 2): Citation[] {
  const out: Citation[] = [];
  for (const doc of matter.documents) {
    for (const chunk of doc.chunks) {
      if (re.test(chunk.text)) {
        out.push({ chunk_id: chunk.chunk_id, quote: chunk.text.slice(0, 220) });
        if (out.length >= limit) return out;
      }
    }
  }
  return out;
}

export function buildBailFactorReport(
  matter: Matter,
  lawTexts: LawText[]
): BailFactorReport {
  if (!matter.documents.length) {
    throw new Error("Upload case PDFs to this matter before running the bail factor check.");
  }

  const factors: BailFactorItem[] = [];

  // 1. Alleged sections on record
  const sectionHits = findFacts(matter, /section/);
  factors.push({
    id: "sections",
    label: "Alleged offences / sections",
    status: sectionHits.length ? "attention" : "missing",
    summary: sectionHits.length
      ? `File records ${sectionHits[0].value}. Verify whether each section is bailable or non-bailable against the official statute schedule before arguing bail.`
      : "No statutory sections were verified from the uploaded papers yet.",
    citations: sectionHits.slice(0, 2).map((h) => h.citation),
  });

  // 2. Arrest / custody date consistency
  const arrestConflicts = (matter.readiness?.contradictions.items || []).filter((c) =>
    /arrest|custody|remand|date/i.test(c.topic)
  );
  const arrestHits = findFacts(matter, /arrest|custody|remand|surrender/);
  if (arrestConflicts.length) {
    const c = arrestConflicts[0];
    factors.push({
      id: "custody_timeline",
      label: "Custody & arrest date consistency",
      status: "attention",
      summary: `Conflict flagged on ${c.topic}: ${c.explanation} Address this discrepancy directly at hearing (including 24-hour production timing under Article 22(2)).`,
      citations: c.sides.slice(0, 2).map((s) => ({ chunk_id: s.chunk_id, quote: s.quote })),
    });
  } else if (arrestHits.length) {
    factors.push({
      id: "custody_timeline",
      label: "Custody & arrest status",
      status: "favorable",
      summary: `Custody/arrest record found without date contradiction: ${arrestHits[0].value}.`,
      citations: arrestHits.slice(0, 2).map((h) => h.citation),
    });
  } else {
    factors.push({
      id: "custody_timeline",
      label: "Custody & arrest status",
      status: "missing",
      summary: "No arrest date, custody status, or remand record verified in this matter.",
      citations: [],
    });
  }

  // 3. Prior bail applications
  const priorBailHits = findFacts(matter, /(previous|prior|earlier)_bail|bail_order/);
  const priorMentions = searchChunks(matter, /\b(previous|prior|earlier)\s+bail|bail\s+(rejected|dismissed|allowed|pending)\b/i);
  factors.push({
    id: "previous_bail",
    label: "Previous bail history",
    status: priorBailHits.length ? "favorable" : priorMentions.length ? "attention" : "missing",
    summary: priorBailHits.length
      ? `Prior bail history is stated in the file: ${priorBailHits[0].value}.`
      : priorMentions.length
      ? "Possible mention of prior bail appears in the text. Open the passage to confirm status before filing."
      : "No statement about previous bail applications was found. Confirm directly with the client so the filing discloses prior history accurately.",
    citations: priorBailHits.length
      ? priorBailHits.slice(0, 2).map((h) => h.citation)
      : priorMentions,
  });

  // 4. Criminal antecedents / cooperation
  const cleanHits = searchChunks(
    matter,
    /\b(no\s+previous|clean\s+antecedent|no\s+criminal|first\s+offen|cooperat\w*\s+with|not\s+wanted)\b/i
  );
  const adverseHits = searchChunks(
    matter,
    /\b(habitual|history\s+sheeter|abscond\w*|tamper\w*|repeat\s+offen|previous\s+conviction)\b/i
  );
  if (adverseHits.length) {
    factors.push({
      id: "antecedents",
      label: "Antecedents & cooperation",
      status: "attention",
      summary: "File contains language referencing risk or prior conduct. Review the cited passage carefully before making representations to the court.",
      citations: adverseHits,
    });
  } else if (cleanHits.length) {
    factors.push({
      id: "antecedents",
      label: "Antecedents & cooperation",
      status: "favorable",
      summary: "Uploaded file contains language indicating clean antecedents or cooperation.",
      citations: cleanHits,
    });
  } else {
    factors.push({
      id: "antecedents",
      label: "Antecedents & cooperation",
      status: "missing",
      summary: "No verified statement on criminal antecedents or investigation cooperation was found in the papers.",
      citations: [],
    });
  }

  // 5. Recovery / investigation notes
  const recoveryHits = searchChunks(matter, /\b(recover\w*|seiz\w*|panchnama|no\s+recovery)\b/i);
  factors.push({
    id: "recovery",
    label: "Recovery / seizure record",
    status: recoveryHits.length ? "attention" : "missing",
    summary: recoveryHits.length
      ? "Seizure or recovery references appear in the uploaded file. Check whether recovery links to the applicant and whether independent witnesses are listed."
      : "No seizure or recovery statement was located in the uploaded passages.",
    citations: recoveryHits,
  });

  // 6. Core court & FIR details
  const coreReady =
    findFacts(matter, /^court/).length > 0 &&
    findFacts(matter, /^(case|fir|crime)_?(no|num)/).length > 0 &&
    findFacts(matter, /^accused(_\d+)?_name$/).length > 0;
  const courtCites = [
    ...findFacts(matter, /^court/).slice(0, 1).map((h) => h.citation),
    ...findFacts(matter, /^(case|fir|crime)_?(no|num)/).slice(0, 1).map((h) => h.citation),
  ];
  factors.push({
    id: "filing_identity",
    label: "Court, FIR & accused particulars",
    status: coreReady ? "favorable" : "missing",
    summary: coreReady
      ? "Court, FIR/case number, and accused name are verified across the uploaded papers."
      : "One or more core identifiers (court, FIR number, or accused name) are missing or unverified.",
    citations: courtCites,
  });

  // Match relevant statutory references already in the chamber library
  const refMatches = lawTexts
    .filter((l) => /436|437|438|439|478|480|482|483|article 21|article 22|167|187|41a|section 35/i.test(l.section))
    .slice(0, 6)
    .map((l) => ({
      law_id: l.id,
      title: l.title,
      section: l.section,
      source_url: l.source_url,
      excerpt: l.excerpt,
    }));

  const favorableCount = factors.filter((f) => f.status === "favorable").length;
  const attentionCount = factors.filter((f) => f.status === "attention").length;
  const missingCount = factors.filter((f) => f.status === "missing").length;

  return {
    checked_at: nowIso(),
    doc_ids: matter.documents.map((d) => d.doc_id),
    disclaimer:
      "File-grounded factor checklist only. Law Lens does not predict whether a court will grant or refuse bail. Every point links strictly to this matter's papers and must be verified by the advocate.",
    counts: {
      favorable: favorableCount,
      attention: attentionCount,
      missing: missingCount,
    },
    factors,
    law_references: refMatches,
  };
}
