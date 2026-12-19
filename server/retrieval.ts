import type { Chunk } from "./types.ts";

const STOP = new Set([
  "a", "an", "the", "of", "to", "in", "on", "at", "by", "for", "and", "or", "is", "are", "was",
  "were", "be", "been", "has", "have", "had", "that", "this", "with", "as", "it", "its", "from",
  "what", "which", "who", "whom", "when", "where", "how", "does", "did", "do", "any", "there",
]);

function stem(word: string): string {
  for (const suffix of ["ing", "ed", "es", "ly", "s"]) {
    if (word.length > suffix.length + 3 && word.endsWith(suffix)) {
      return word.slice(0, -suffix.length);
    }
  }
  return word;
}

export function tokenize(text: string): string[] {
  const words = (text || "").toLowerCase().match(/[a-z0-9]+/g) || [];
  return words.filter((w) => !STOP.has(w)).map(stem);
}

export function bm25Ranking(
  chunks: Chunk[],
  query: string
): Array<[number, number]> {
  const q = tokenize(query);
  if (!q.length || !chunks.length) return [];

  const corpus = chunks.map((c) => {
    const t = tokenize(c.text);
    return t.length ? t : ["_empty_"];
  });
  const nDocs = corpus.length;
  const docLens = corpus.map((d) => d.length);
  const avgdl = docLens.reduce((a, b) => a + b, 0) / Math.max(nDocs, 1);
  const docFreq = new Map<string, number>();

  for (const doc of corpus) {
    for (const word of new Set(doc)) {
      docFreq.set(word, (docFreq.get(word) || 0) + 1);
    }
  }

  const k1 = 1.5;
  const b = 0.75;
  const scores: Array<[number, number]> = [];

  for (let i = 0; i < nDocs; i++) {
    const doc = corpus[i];
    const tf = new Map<string, number>();
    for (const w of doc) tf.set(w, (tf.get(w) || 0) + 1);
    let score = 0;
    for (const term of q) {
      const f = tf.get(term) || 0;
      if (f === 0) continue;
      const df = docFreq.get(term) || 0;
      const idf = Math.log(1 + (nDocs - df + 0.5) / (df + 0.5));
      const denom = f + k1 * (1 - b + b * (docLens[i] / Math.max(avgdl, 1)));
      score += idf * ((f * (k1 + 1)) / denom);
    }
    if (score > 0) scores.push([i, score]);
  }

  scores.sort((a, bPair) => bPair[1] - a[1]);
  return scores;
}
