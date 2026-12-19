import type { Chunk, Citation, DraftSection, RemovedRecord, Sentence, ValidationStats } from "./types.ts";

export const MISSING_TAG = "[information needed";
const MIN_QUOTE_CHARS = 8;
const MAX_QUOTE_CHARS = 400;

const COMMON = new Set([
  ..."a about above accordance accused act action address addressed adhere advocate affidavit affirm aforesaid after again against age all allow allowed also am an and annexure any appear appearance appeared applicant application apply appropriate april are as aside at august authority bail be been before behalf being belief believe best bond both brief but by can case cases cause central certain charge chief circumstances client co code concealed condition conditions consider considered contd contents copy correct counsel court courts criminal cum custody date dated day days dear december declare deemed deponent detail details district do documents does dr due during each earlier evidence ex except facts factual false february first fit following for from further given government grant granted grounds had has have he hearing held hence her hereby herein hereunder high him his hon'ble honble honour honourable however humble i if in indian information instant investigation investigating is it its january judge judicial july june just justice kindly kumari knowledge law laws learned legal liberty ld lordship lordships madam magistrate march matter may me mentioned miss mo month months monday more most mr mrs ms my name named nature needed nephew niece no not nothing notice november now number october of offence officer on one or order orders other others our out page para paragraph part parties party pass passed penal per person persons petition petitioner petitioners place please police post pray prayed prayer present presented prima procedure proper provisions public reasonable reasons record ref regard regarding regards relative relevant republic residence respectfully respondent respondents rs rupees said saturday section sections see senior september session sessions shall she sheweth shri signature signed sir smt so solemnly some sri state statement statements station submit submitted subject such sunday surety sureties sworn than thank that the their them then there therefore therein these they this those thursday through to trial true truly tuesday two under undersigned undertake undertakes upon us versus verification verified verify vs we wednesday whatever whereas wherefore which who whom will with within without witness witnesses yours your fir pin po gd pw dw".split(/\s+/),
  ..."accordingly according additionally addresses admittedly agency allegation allegations already although amount another answer apart applications arrest arrested aged based because besides being both chargesheet complaint consequently conflict confirmed currently defence demand deadline deponent detained documents document even every father finally firstly further having health here husband incident lastly likewise many moreover mother name names neither nor note notably occupation occurrence offences once only orders passage personal previous prior prosecution rather recipient recovery release released relation relationship remand resolve secondly sender sheet signing similarly since sources source specifically status thereafter thirdly though thus till unless until whereby whether while why yes age address custody surrender instead also hence each where when what how jail liberty bond surety records subsequently furthermore meanwhile initially ultimately immediately notwithstanding pursuant concerning regarding inasmuch whereupon thereupon incidentally apparently allegedly reportedly evidently appellant victim deceased informant complainant convict respondent petitioner prosecutrix investigator medical hospital doctor patient injury injuries treatment clinic vehicle car truck panchnama challan chalan malkhana thana rojnamcha roknama supurdari daroga vakalatnama tahrir parcha fir".split(/\s+/),
  ..."bharatiya nyaya sanhita nagarik suraksha sakshya adhiniyam constitution narcotic drugs psychotropic substances negotiable instruments technology protection children sexual offences dowry prohibition arms atrocities laundering corruption".split(/\s+/),
]);

const STATUTES: Record<string, RegExp[]> = {
  IPC: [/indian penal code/i, /\bipc\b/i],
  CrPC: [/code of criminal procedure/i, /criminal procedure code/i, /\bcrpc\b/i],
  BNS: [/bharatiya nyaya sanhita/i, /\bbns\b/i],
  BNSS: [/bharatiya nagarik suraksha sanhita/i, /\bbnss\b/i],
  BSA: [/bharatiya sakshya adhiniyam/i, /\bbsa\b/i],
  "Evidence Act": [/evidence act/i, /\biea\b/i],
  "NDPS Act": [/narcotic drugs and psychotropic/i, /\bndps\b/i],
  "NI Act": [/negotiable instruments act/i, /\bni act\b/i],
  "IT Act": [/information technology act/i, /\bit act\b/i],
  "POCSO Act": [/protection of children from sexual offences/i, /\bpocso\b/i],
  "Dowry Prohibition Act": [/dowry prohibition act/i],
  "Arms Act": [/arms act/i],
  UAPA: [/unlawful activities/i, /\buapa\b/i],
  PMLA: [/prevention of money laundering/i, /\bpmla\b/i],
  "MV Act": [/motor vehicles act/i, /\bmv act\b/i],
  "SC/ST Act": [/scheduled castes and scheduled tribes/i, /\bsc\/?st act\b/i, /prevention of atrocities/i],
  "Domestic Violence Act": [/protection of women from domestic violence/i, /domestic violence act/i, /\bdv act\b/i, /\bpwdva\b/i],
  "Prevention of Corruption Act": [/prevention of corruption/i, /\bpc act\b/i],
  Constitution: [/constitution of india/i, /\bconstitution\b/i, /\barticle \d+/i],
};

const STATUTE_ACRONYMS = new Set([
  "ipc", "crpc", "bns", "bnss", "bsa", "iea", "ndps", "pocso", "uapa", "pmla", "pwdva",
]);

const MONTH_MAP: Record<string, string> = {
  january: "1", february: "2", march: "3", april: "4", may: "5", june: "6",
  july: "7", august: "8", september: "9", october: "10", november: "11", december: "12",
  jan: "1", feb: "2", mar: "3", apr: "4", jun: "6", jul: "7", aug: "8",
  sep: "9", sept: "9", oct: "10", nov: "11", dec: "12",
};

const TEMPLATE_FORMULAS =
  /\b(pray\w*|prayer|craves?\s+leave|liberty\s+to|grant\s+bail|interim\s+bail|be\s+pleased\s+to|pass\s+such\s+other\s+order|just\s+and\s+proper|equity\s+and\s+justice|meet\s+the\s+ends\s+of\s+justice|undertak\w*|abide\s+by|terms\s+and\s+conditions|cooperat\w*\s+with|not\s+tamper|not\s+flee|not\s+influence|available\s+for\s+investigation|join\s+investigation|furnish\s+surety|attend\s+the\s+court|solemnly\s+affirm\w*|verified\s+at|contents\s+of\s+paragraph\w*|true\s+to\s+my\s+knowledge|true\s+to\s+best\s+of|belief\s+and\s+information|deponent|sworn\s+before\s+me|most\s+respectfully\s+sheweth|respectfully\s+submitted|in\s+the\s+court\s+of|application\s+on\s+behalf\s+of|may\s+it\s+please\s+your\s+honour|and\s+for\s+this\s+act\s+of\s+kindness|shall\s+ever\s+pray|court\s+deems?\s+fit|interest\s+of\s+justice|ad\s+interim|relief\s+sought|bona\s+fide)\b/i;

export function canon(text: string): string {
  return (text || "")
    .replace(/\u00a0/g, " ")
    .replace(/[\u2018\u2019\u201b`]/g, "'")
    .replace(/[\u201c\u201d\u201f]/g, '"')
    .replace(/[\u2010-\u2015]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function squashAcronyms(text: string): string {
  return (text || "").replace(/\b((?:[A-Za-z]{1,3}\.){2,})/g, (m) => m.replace(/\./g, ""));
}

function normNumber(token: string): string {
  const cleaned = token.toLowerCase().replace(/^(\d+)(st|nd|rd|th)$/, "$1");
  return /^\d+$/.test(cleaned) ? String(parseInt(cleaned, 10)) : cleaned;
}

export function sourceTokens(text: string): Set<string> {
  const words = squashAcronyms(text).toLowerCase().match(/[a-z0-9]+/g) || [];
  const tokens = new Set<string>();
  for (const w of words) {
    tokens.add(normNumber(w));
    if (MONTH_MAP[w]) tokens.add(MONTH_MAP[w]);
  }
  return tokens;
}

export function stripMarkers(text: string): string {
  return (text || "")
    .replace(/\[information needed[^\]]*\]/gi, " ")
    .replace(/^\s*\(?([0-9]{1,2}|[ivxlc]{1,5}|[a-h])[.)]\s+/i, "");
}

export function criticalTokens(text: string): Array<[string, string]> {
  const cleaned = squashAcronyms(stripMarkers(text));
  const tokens: Array<[string, string]> = [];
  const matches = cleaned.match(/[A-Za-z0-9]+(?:'[A-Za-z]+)?/g) || [];

  for (const raw of matches) {
    const word = raw.replace(/'s$/, "");
    const low = word.toLowerCase();
    if (/\d/.test(word)) {
      tokens.push(["number", normNumber(low)]);
    } else if (
      word[0] &&
      word[0] === word[0].toUpperCase() &&
      word[0] !== word[0].toLowerCase() &&
      word.length >= 2 &&
      !COMMON.has(low) &&
      !STATUTE_ACRONYMS.has(low)
    ) {
      if (low.endsWith("ly") && low.length > 3) continue;
      tokens.push(["name", low]);
    }
  }

  for (const [law, patterns] of Object.entries(STATUTES)) {
    if (patterns.some((p) => p.test(cleaned))) {
      tokens.push(["law", law]);
    }
  }

  const seen = new Set<string>();
  const unique: Array<[string, string]> = [];
  for (const t of tokens) {
    const key = `${t[0]}:${t[1]}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(t);
    }
  }
  return unique;
}

function lawSupported(law: string, sourceText: string): boolean {
  const normSource = squashAcronyms(sourceText || "");
  return (STATUTES[law] || []).some((p) => p.test(normSource));
}

export function unsupportedTokens(text: string, sourceText: string): string[] {
  const words = sourceTokens(sourceText);
  const missing: string[] = [];
  for (const [kind, value] of criticalTokens(text)) {
    const ok = kind === "law" ? lawSupported(value, sourceText) : words.has(value);
    if (!ok) missing.push(value);
  }
  return missing;
}

export function isTemplate(text: string): boolean {
  return TEMPLATE_FORMULAS.test(stripMarkers(text));
}

export function isFactual(text: string): boolean {
  if (criticalTokens(text).length > 0) return true;
  if ((text || "").toLowerCase().includes(MISSING_TAG)) return false;
  if (isTemplate(text)) return false;
  return true;
}

export function hasNegation(text: string): boolean {
  let clean = (text || "").replace(
    /\b(fir|case|cc|rc|mlc|serial|sl|item|flat|house|plot|page|para|paragraph|cr)\s*no\.?\s*\d*/gi,
    ""
  );
  clean = clean.replace(/\bno\.\s*\d*/gi, "");
  clean = clean.replace(/\bno\s*[.:#]\s*\d*/gi, "");
  clean = clean.replace(/\bno\s+\d+\b/gi, "");
  return /\b(not|never|nil|neither|nor|none|n't)\b|\bno\b(?!\s*[.:#\d])/i.test(clean);
}

function quoteParts(quote: string): string[] {
  return (quote || "")
    .split(/\.\.\.|\u2026/)
    .map((p) => p.trim())
    .filter(Boolean);
}

function containsInOrder(chunkText: string, parts: string[], maxGap = 250): boolean {
  const text = canon(chunkText);
  let pos = 0;
  for (let i = 0; i < parts.length; i++) {
    const pCan = canon(parts[i]);
    const idx = text.indexOf(pCan, pos);
    if (idx === -1) return false;
    if (i > 0 && idx - pos > maxGap) return false;
    pos = idx + pCan.length;
  }
  return true;
}

export function checkCitation(
  citation: Partial<Citation>,
  byId: Map<string, Chunk>,
  chunks: Chunk[]
): [Citation | null, string] {
  const quote = String(citation.quote || "").trim().replace(/^"+|"+$/g, "").trim();
  const claimed = String(citation.chunk_id || "").trim();
  const parts = quoteParts(quote);
  if (!parts.length || canon(quote).length < MIN_QUOTE_CHARS || quote.length > MAX_QUOTE_CHARS) {
    return [null, "quote missing, too short or too long"];
  }
  if (parts.length > 1) {
    for (const p of parts) {
      if ((p.toLowerCase().match(/[a-z0-9]+/g) || []).length < 3) {
        return [null, "quote pieces separated by ellipses must be at least 3 words"];
      }
    }
  }
  const claimedChunk = byId.get(claimed);
  if (claimedChunk && containsInOrder(claimedChunk.text, parts)) {
    return [{ chunk_id: claimed, quote }, "ok"];
  }
  for (const c of chunks) {
    if (containsInOrder(c.text, parts)) {
      return [{ chunk_id: c.chunk_id, quote }, `chunk ID corrected from ${claimed || "none"}`];
    }
  }
  if (!claimedChunk) return [null, `chunk ${claimed || "(none)"} does not exist`];
  return [null, `quote not found in ${claimed}`];
}

function placeholder(label: string): string {
  return `[information needed: ${label}]`;
}

export function audit(
  sentences: Sentence[],
  chunks: Chunk[]
): Array<{ text: string; problem: string }> {
  const byId = new Map(chunks.map((c) => [c.chunk_id, c]));
  const problems: Array<{ text: string; problem: string }> = [];

  for (const s of sentences || []) {
    if (!s || typeof s !== "object") continue;
    const text = s.text || "";
    const cits = Array.isArray(s.citations) ? s.citations : [];
    for (const c of cits) {
      if (!c || typeof c !== "object") continue;
      const chunk = byId.get(c.chunk_id);
      const parts = quoteParts(c.quote || "");
      const shortPiece =
        parts.length > 1 &&
        parts.some((p) => (p.toLowerCase().match(/[a-z0-9]+/g) || []).length < 3);
      if (!parts.length || !chunk || !containsInOrder(chunk.text, parts) || shortPiece) {
        problems.push({ text, problem: `bad citation ${c.chunk_id}` });
      }
    }
    if (isFactual(text)) {
      if (!cits.length) {
        problems.push({ text, problem: "factual sentence without citation" });
        continue;
      }
      const cited = cits
        .filter((c) => c && byId.has(c.chunk_id))
        .map((c) => byId.get(c.chunk_id)!.text)
        .join(" ");
      const bad = unsupportedTokens(text, cited);
      if (bad.length) {
        problems.push({ text, problem: "unsupported: " + bad.join(", ") });
      } else if (hasNegation(text) !== hasNegation(cited)) {
        problems.push({ text, problem: "negation mismatch with cited source" });
      }
    }
  }
  return problems;
}

export function validateSentences(
  sentences: Partial<Sentence>[] | undefined,
  chunks: Chunk[]
): { sentences: Sentence[]; removed: RemovedRecord[]; stats: ValidationStats } {
  const byId = new Map(chunks.map((c) => [c.chunk_id, c]));
  const out: Sentence[] = [];
  const removed: RemovedRecord[] = [];
  const stats: ValidationStats = {
    sentences: 0,
    fact_claims: 0,
    verified: 0,
    repaired: 0,
    replaced: 0,
    removed: 0,
    template: 0,
    missing: 0,
    citations_total: 0,
    citations_verified: 0,
    citations_corrected: 0,
    citations_invalid: 0,
    unsupported_tokens: [],
    groundedness_before_pct: 100,
    groundedness_after_pct: 100,
    fabrications_left: 0,
  };
  const unsupportedSet = new Set<string>();

  for (const s of sentences || []) {
    if (!s || typeof s !== "object") continue;
    let text = String(s.text || "").replace(/\s+/g, " ").trim();
    if (!text) continue;
    stats.sentences += 1;
    const kind = String(s.type || "fact").toLowerCase();
    const citations = Array.isArray(s.citations) ? s.citations : [];

    const good: Citation[] = [];
    const seenCit = new Set<string>();
    const issues: string[] = [];

    for (const cit of citations) {
      if (!cit || typeof cit !== "object") continue;
      stats.citations_total += 1;
      const [verified, note] = checkCitation(cit, byId, chunks);
      if (verified) {
        const key = `${verified.chunk_id}::${verified.quote}`;
        if (!seenCit.has(key)) {
          seenCit.add(key);
          good.push(verified);
        }
        stats.citations_verified += 1;
        if (note !== "ok") {
          stats.citations_corrected += 1;
          issues.push(note);
        }
      } else {
        stats.citations_invalid += 1;
        issues.push(`citation removed: ${note}`);
      }
    }

    const hasMissingTag = text.toLowerCase().includes(MISSING_TAG);
    const factual = isFactual(text);

    if (!factual) {
      if (hasMissingTag || kind === "missing") {
        stats.missing += 1;
        if (!hasMissingTag) text = placeholder(text.replace(/\.+$/, ""));
        out.push({ text, type: "missing", citations: [], status: "missing", issues });
      } else {
        stats.template += 1;
        out.push({ text, type: "template", citations: good, status: "template", issues });
      }
      continue;
    }

    stats.fact_claims += 1;
    const citedText = good.map((c) => byId.get(c.chunk_id)?.text || "").join(" ");
    const missingTokens = good.length
      ? unsupportedTokens(text, citedText)
      : criticalTokens(text).map(([, v]) => v);
    const negMismatch = good.length > 0 && hasNegation(text) !== hasNegation(citedText);

    if (good.length > 0 && missingTokens.length === 0 && !negMismatch) {
      const status = issues.length > 0 ? "repaired" : "verified";
      if (status === "repaired") stats.repaired += 1;
      else stats.verified += 1;
      out.push({
        text,
        type: hasMissingTag ? "missing" : "fact",
        citations: good,
        status,
        issues,
      });
      continue;
    }

    let reason: string;
    if (!good.length) {
      reason = "no verified citation";
    } else if (missingTokens.length) {
      reason = "not supported by the cited source: " + missingTokens.slice(0, 6).join(", ");
    } else {
      reason = "negation mismatch between claim and cited source";
    }

    for (const tok of missingTokens) unsupportedSet.add(tok);
    const record: RemovedRecord = { original_text: text, type: kind, reason, issues };
    if (kind === "template") {
      stats.removed += 1;
      removed.push(record);
    } else {
      stats.replaced += 1;
      removed.push(record);
      out.push({
        text: placeholder("verified source for this statement"),
        type: "missing",
        citations: [],
        status: "replaced",
        issues: [reason, ...issues],
        original_text: text,
      });
    }
  }

  const claims = stats.fact_claims;
  const passed = stats.verified + stats.repaired;
  stats.groundedness_before_pct = claims ? Math.round((1000 * passed) / claims) / 10 : 100.0;
  stats.groundedness_after_pct = 100.0;
  stats.unsupported_tokens = Array.from(unsupportedSet).sort();
  stats.fabrications_left = audit(out, chunks).length;
  return { sentences: out, removed, stats };
}

export function validateDraft(
  sections: DraftSection[],
  chunks: Chunk[]
): { sections: DraftSection[]; removed: RemovedRecord[]; stats: ValidationStats } {
  const allRemoved: RemovedRecord[] = [];
  const outSections: DraftSection[] = [];
  let totals: ValidationStats | null = null;
  const unsupportedSet = new Set<string>();

  for (const sec of sections) {
    const res = validateSentences(sec.sentences, chunks);
    for (const r of res.removed) {
      r.section = sec.heading || sec.id;
      allRemoved.push(r);
    }
    outSections.push({ id: sec.id, heading: sec.heading, sentences: res.sentences });
    for (const t of res.stats.unsupported_tokens) unsupportedSet.add(t);
    if (!totals) {
      totals = { ...res.stats };
    } else {
      totals.sentences += res.stats.sentences;
      totals.fact_claims += res.stats.fact_claims;
      totals.verified += res.stats.verified;
      totals.repaired += res.stats.repaired;
      totals.replaced += res.stats.replaced;
      totals.removed += res.stats.removed;
      totals.template += res.stats.template;
      totals.missing += res.stats.missing;
      totals.citations_total += res.stats.citations_total;
      totals.citations_verified += res.stats.citations_verified;
      totals.citations_corrected += res.stats.citations_corrected;
      totals.citations_invalid += res.stats.citations_invalid;
    }
  }

  const finalTotals = totals || validateSentences([], chunks).stats;
  const claims = finalTotals.fact_claims;
  finalTotals.groundedness_before_pct = claims
    ? Math.round((1000 * (finalTotals.verified + finalTotals.repaired)) / claims) / 10
    : 100.0;
  finalTotals.groundedness_after_pct = 100.0;
  finalTotals.unsupported_tokens = Array.from(unsupportedSet).sort();
  finalTotals.fabrications_left = outSections.reduce(
    (sum, s) => sum + audit(s.sentences, chunks).length,
    0
  );
  return { sections: outSections, removed: allRemoved, stats: finalTotals };
}
