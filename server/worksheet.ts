import * as config from "./config.ts";
import * as geminiClient from "./geminiClient.ts";
import { buildDraftPrompt } from "./prompts.ts";
import { makeId, nowIso } from "./store.ts";
import type {
  BailWorksheet,
  CaseDocument,
  Chunk,
  DraftSection,
  Matter,
  ReadinessReport,
  Sentence,
  WorksheetSentence,
} from "./types.ts";
import * as validator from "./validator.ts";

const BAIL_SECTIONS: Array<[string, string]> = [
  ["header", "Court and case details"],
  ["parties", "Parties"],
  ["facts", "Facts from the file"],
  ["grounds", "Grounds for bail"],
  ["prayer", "Prayer"],
  ["verification", "Verification"],
];

const TEMPLATES: Record<string, string[]> = {
  prayer: [
    "It is therefore most respectfully prayed that the Ld. Court may be pleased to grant bail to the accused person(s) on such terms and conditions as the Ld. Court may deem fit and proper.",
    "The accused person(s) undertake to abide by every condition that may be imposed by the Ld. Court.",
  ],
  verification: [
    "The contents of this application are true to the best of the knowledge and belief of the applicant(s), and nothing material has been concealed.",
  ],
};

function allChunks(documents: CaseDocument[]): Chunk[] {
  return documents.flatMap((d) => d.chunks);
}

function factsBlock(documents: CaseDocument[]): string {
  const lines: string[] = [];
  for (const d of documents) {
    for (const [key, f] of Object.entries(d.facts)) {
      lines.push(`${d.doc_id}.${key} = ${f.value} | ${f.chunk_id} | "${f.quote}"`);
    }
  }
  return lines.join("\n").slice(0, 40_000) || "(none)";
}

function passagesBlock(chunks: Chunk[]): string {
  const out: string[] = [];
  let size = 0;
  for (const c of chunks) {
    const line = `[${c.chunk_id}] ${c.text}`;
    if (size + line.length > 100_000) break;
    out.push(line);
    size += line.length;
  }
  return out.join("\n") || "(none)";
}

function buildFallbackSections(
  documents: CaseDocument[],
  readiness: ReadinessReport
): Record<string, Sentence[]> {
  const sections: Record<string, Sentence[]> = {};
  for (const [sid] of BAIL_SECTIONS) sections[sid] = [];

  for (const d of documents) {
    for (const [key, f] of Object.entries(d.facts)) {
      const label = key.replace(/[_\d]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
      const val = String(f.value || "").trim().replace(/\.+$/, "");
      if (!val || val.toLowerCase().includes(validator.MISSING_TAG)) continue;

      let target = "facts";
      if (/^(court|district|police_station|case|fir|crime|section|judge|order)/.test(key)) {
        target = "header";
      } else if (/^(complainant|informant|accused|other_accused|petitioner|applicant)/.test(key)) {
        target = "parties";
      } else if (/antecedent|no previous|clean|coop/.test(val.toLowerCase()) || /antecedent/.test(key)) {
        target = "grounds";
      }

      const text =
        val.toUpperCase() === "BLANK"
          ? `As recorded, ${label} is left blank in the document.`
          : `As recorded, ${label}: ${val}.`;
      sections[target].push({
        text,
        type: "fact",
        citations: [{ chunk_id: f.chunk_id, quote: f.quote }],
      });
    }
  }

  // Explicitly surface any conflicts without picking a side
  for (const c of readiness.contradictions.items) {
    sections.facts.push({
      text: `[information needed: resolve conflict about ${c.topic} (${c.sides.map((s) => s.chunk_id).join(" vs ")})]`,
      type: "missing",
      citations: [],
    });
  }

  // Explicitly mark missing/blank required fields
  for (const f of readiness.fields) {
    if (f.status !== "found" && f.importance === "required") {
      sections.facts.push({
        text: `${f.label}: [information needed: ${f.label.toLowerCase()}]`,
        type: "missing",
        citations: [],
      });
    }
  }

  for (const [sid, lines] of Object.entries(TEMPLATES)) {
    for (const t of lines) {
      sections[sid].push({ text: t, type: "template", citations: [] });
    }
  }
  return sections;
}

function normaliseSections(raw: Record<string, any>): DraftSection[] {
  const rawSections = raw?.sections ?? raw ?? {};
  const map: Record<string, Sentence[]> = {};
  if (Array.isArray(rawSections)) {
    for (const s of rawSections) {
      if (s && typeof s === "object") {
        map[String(s.id)] = Array.isArray(s.sentences) ? s.sentences : [];
      }
    }
  } else if (rawSections && typeof rawSections === "object") {
    for (const [k, v] of Object.entries(rawSections)) {
      if (Array.isArray(v)) map[k] = v;
    }
  }
  return BAIL_SECTIONS.map(([id, heading]) => ({
    id,
    heading,
    sentences: Array.isArray(map[id]) ? map[id] : [],
  }));
}

export async function generateBailWorksheet(
  matter: Matter,
  instructions: string,
  generatedByName: string
): Promise<BailWorksheet> {
  if (!matter.readiness) {
    throw new Error("Readiness gate must be run before opening the bail worksheet.");
  }
  if (!matter.documents.length) {
    throw new Error("Upload case PDFs before generating the bail worksheet.");
  }

  const readiness = matter.readiness;
  const chunks = allChunks(matter.documents);
  const notes: string[] = [];
  let source: "gemini" | "backup_template" = "backup_template";
  let rawSections: DraftSection[] | null = null;

  const hasKey = Boolean(process.env.GEMINI_API_KEY || config.GEMINI_API_KEY);
  if (hasKey) {
    const prompt = buildDraftPrompt({
      label: "Bail Application",
      sections: BAIL_SECTIONS.map(([id, h]) => `- ${id}: ${h}`).join("\n"),
      missing:
        readiness.fields
          .filter((f) => f.status !== "found")
          .map((f) => `- ${f.label} (${f.status})`)
          .join("\n") || "(none)",
      contradictions:
        readiness.contradictions.items
          .map(
            (c) =>
              `- ${c.topic}: ${c.sides.map((s) => `${s.chunk_id} "${s.quote}"`).join(" vs ")}`
          )
          .join("\n") || "(none)",
      instructions: instructions.trim() || "(none)",
      facts: factsBlock(matter.documents),
      passages: passagesBlock(chunks),
    });

    try {
      const generated = await geminiClient.generateJson(prompt);
      const normalised = normaliseSections(generated);
      if (normalised.some((s) => s.sentences.length > 0)) {
        rawSections = normalised;
        source = "gemini";
      } else {
        throw new Error("Model returned an empty draft.");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      notes.push(`Used verified-fact worksheet builder (${msg.slice(0, 140)}).`);
    }
  } else {
    notes.push("Built directly from quote-verified extracted facts and bail template clauses.");
  }

  if (!rawSections) {
    const fb = buildFallbackSections(matter.documents, readiness);
    rawSections = BAIL_SECTIONS.map(([id, heading]) => ({
      id,
      heading,
      sentences: fb[id],
    }));
  }

  const { sections, removed, stats } = validator.validateDraft(rawSections, chunks);
  const sentences: WorksheetSentence[] = [];
  for (const sec of sections) {
    for (const s of sec.sentences) {
      const kind: WorksheetSentence["type"] =
        s.type === "template" ? "template" : s.type === "missing" ? "missing" : "fact";
      sentences.push({
        id: makeId("snt"),
        section_id: sec.id,
        section_heading: sec.heading,
        text: s.text,
        original_text: s.original_text,
        type: kind,
        citations: s.citations || [],
        validator_status: s.status || "verified",
        issues: s.issues || [],
        review_state: "pending",
        edited_by: null,
        edited_at: null,
        approved: false,
        approved_by: null,
        approved_at: null,
      });
    }
  }

  return {
    title: `Bail Application — ${matter.title}`,
    generated_at: nowIso(),
    generated_by: generatedByName,
    doc_ids: matter.documents.map((d) => d.doc_id),
    source,
    instructions,
    retrieval_mode: source === "gemini" ? "gemini + validator" : "verified facts + validator",
    notes,
    sections: BAIL_SECTIONS.map(([id, heading]) => ({ id, heading })),
    sentences,
    removed,
    validation: stats,
    approval: {
      status: "draft",
      submitted_by: null,
      submitted_at: null,
      approved_by: null,
      approved_by_name: null,
      approved_at: null,
      approval_note: null,
    },
  };
}
