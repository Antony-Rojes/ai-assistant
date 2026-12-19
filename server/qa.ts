import * as config from "./config.ts";
import * as geminiClient from "./geminiClient.ts";
import { buildQaPrompt } from "./prompts.ts";
import { bm25Ranking, tokenize } from "./retrieval.ts";
import { makeId, nowIso } from "./store.ts";
import type { Chunk, LawCitation, LawText, Matter, QaTurn, Sentence } from "./types.ts";
import * as validator from "./validator.ts";

function findMatchingLawTexts(question: string, lawTexts: LawText[], limit = 3): LawCitation[] {
  if (!lawTexts.length) return [];
  const qTokens = new Set(tokenize(question));
  if (!qTokens.size) return [];

  const scored = lawTexts
    .map((law) => {
      const textTokens = tokenize(`${law.title} ${law.section} ${law.excerpt}`);
      let hits = 0;
      for (const t of textTokens) {
        if (qTokens.has(t)) hits += 1;
      }
      // Section number exact match boost
      const numMatches = question.match(/\b\d+[A-Za-z]?\b/g) || [];
      for (const n of numMatches) {
        if (law.section.toLowerCase().includes(n.toLowerCase())) hits += 4;
      }
      return { law, hits };
    })
    .filter((x) => x.hits > 0)
    .sort((a, b) => b.hits - a.hits)
    .slice(0, limit);

  return scored.map(({ law }) => ({
    law_id: law.id,
    title: law.title,
    section: law.section,
    source_url: law.source_url,
    excerpt: law.excerpt,
  }));
}

function buildExtractiveAnswer(selected: Chunk[], question: string): Partial<Sentence>[] {
  if (!selected.length) {
    return [
      {
        text: `[information needed: this matter's files do not contain an answer to "${question.slice(0, 80)}"]`,
        type: "missing",
        citations: [],
      },
    ];
  }
  return selected.slice(0, 3).map((c) => {
    const quote = c.text.slice(0, 200);
    return {
      text: `The file records: "${quote}"`,
      type: "fact",
      citations: [{ chunk_id: c.chunk_id, quote }],
    };
  });
}

export async function askMatterQuestion(
  matter: Matter,
  question: string,
  lawTexts: LawText[],
  askedBy: string
): Promise<QaTurn> {
  const q = (question || "").trim();
  if (!q) throw new Error("Question is empty.");
  if (!matter.documents.length) {
    throw new Error("Upload case PDFs to this matter before asking questions.");
  }

  const chunks = matter.documents.flatMap((d) => d.chunks);
  // Matter-scoped BM25 ranking keeps follow-ups strictly inside this matter
  const lastTurn = matter.questions[matter.questions.length - 1];
  const expandedQuery = lastTurn ? `${q} ${lastTurn.question}` : q;
  const ranked = bm25Ranking(chunks, q);
  const effectiveRanked = ranked.length ? ranked : bm25Ranking(chunks, expandedQuery);
  const selected = effectiveRanked.slice(0, 6).map(([idx]) => chunks[idx]);

  const lawCitations = findMatchingLawTexts(q, lawTexts, 3);
  const notes: string[] = [];
  let source = "file_search";
  let rawSentences: Partial<Sentence>[] | null = null;

  const hasKey = Boolean(process.env.GEMINI_API_KEY || config.GEMINI_API_KEY);
  if (hasKey && selected.length) {
    const history = matter.questions
      .slice(-4)
      .map((t) => `Q: ${t.question.slice(0, 250)}\nA: ${t.sentences.map((s) => s.text).join(" ").slice(0, 400)}`)
      .join("\n") || "(none)";
    const facts = matter.documents
      .flatMap((d) =>
        Object.entries(d.facts).map(([k, f]) => `${d.doc_id}.${k} = ${f.value} | ${f.chunk_id} | "${f.quote}"`)
      )
      .join("\n")
      .slice(0, 10_000) || "(none)";
    const passages = selected.map((c) => `[${c.chunk_id}] ${c.text}`).join("\n");

    try {
      const raw = await geminiClient.generateJson(
        buildQaPrompt({ history, facts, passages, question: q })
      );
      if (Array.isArray(raw?.sentences) && raw.sentences.length > 0) {
        rawSentences = raw.sentences;
        source = "gemini";
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      notes.push(`Showing direct passages from the file (${msg.slice(0, 120)}).`);
    }
  }

  if (!rawSentences) {
    rawSentences = buildExtractiveAnswer(selected, q);
  }

  const { sentences, stats } = validator.validateSentences(rawSentences, chunks);
  if (!sentences.length) {
    sentences.push({
      text: "[information needed: the file does not contain a verifiable answer to this question]",
      type: "missing",
      citations: [],
      status: "missing",
      issues: [],
    });
  }

  return {
    id: makeId("qa"),
    question: q,
    sentences,
    law_citations: lawCitations,
    validation: stats,
    source,
    notes,
    asked_by: askedBy,
    asked_at: nowIso(),
  };
}
