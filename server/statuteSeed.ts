import { makeId, nowIso } from "./store.ts";
import type { LawLensStore, LawText } from "./types.ts";

interface BuiltinStatute {
  key: string;
  title: string;
  section: string;
  source_url: string;
  excerpt: string;
}

/**
 * Concise reference summaries pointing to official public India Code links.
 * Clearly labeled as reference summaries so chambers verify full verbatim text before citing.
 */
const BUILTIN_STATUTES: BuiltinStatute[] = [
  {
    key: "const-art-21",
    title: "Constitution of India",
    section: "Article 21",
    source_url: "https://www.indiacode.nic.in/",
    excerpt:
      "Reference summary: Protection of life and personal liberty — no person shall be deprived of life or personal liberty except according to procedure established by law. Verify verbatim text at the official link.",
  },
  {
    key: "const-art-22",
    title: "Constitution of India",
    section: "Article 22(1)–(2)",
    source_url: "https://www.indiacode.nic.in/",
    excerpt:
      "Reference summary: Arrested persons must be informed of grounds of arrest, may consult a legal practitioner, and must be produced before the nearest magistrate within 24 hours (excluding travel time). Verify verbatim text at the official link.",
  },
  {
    key: "crpc-41a",
    title: "Code of Criminal Procedure, 1973 (CrPC)",
    section: "Section 41A",
    source_url: "https://www.indiacode.nic.in/",
    excerpt:
      "Reference summary: Notice of appearance before a police officer where arrest is not required under Section 41(1). Compliance generally bars arrest unless reasons are recorded. Verify verbatim text at the official link.",
  },
  {
    key: "crpc-167",
    title: "Code of Criminal Procedure, 1973 (CrPC)",
    section: "Section 167(2)",
    source_url: "https://www.indiacode.nic.in/",
    excerpt:
      "Reference summary: Custody remand limits during investigation and entitlement to default (statutory) bail if the chargesheet is not filed within 60 or 90 days depending on the offence. Verify verbatim text at the official link.",
  },
  {
    key: "crpc-436",
    title: "Code of Criminal Procedure, 1973 (CrPC)",
    section: "Section 436",
    source_url: "https://www.indiacode.nic.in/",
    excerpt:
      "Reference summary: Regular bail in bailable offences, where release on bail is a statutory right subject to bond/surety terms. Verify verbatim text at the official link.",
  },
  {
    key: "crpc-437",
    title: "Code of Criminal Procedure, 1973 (CrPC)",
    section: "Section 437",
    source_url: "https://www.indiacode.nic.in/",
    excerpt:
      "Reference summary: Bail by a Magistrate in non-bailable offences, subject to statutory restrictions (such as offences punishable with death or life imprisonment) and recorded reasons/conditions. Verify verbatim text at the official link.",
  },
  {
    key: "crpc-438",
    title: "Code of Criminal Procedure, 1973 (CrPC)",
    section: "Section 438",
    source_url: "https://www.indiacode.nic.in/",
    excerpt:
      "Reference summary: Direction for grant of bail to a person apprehending arrest (anticipatory bail) by a Sessions Court or High Court, considering accusation nature, antecedents, and flight risk. Verify verbatim text at the official link.",
  },
  {
    key: "crpc-439",
    title: "Code of Criminal Procedure, 1973 (CrPC)",
    section: "Section 439",
    source_url: "https://www.indiacode.nic.in/",
    excerpt:
      "Reference summary: Special powers of the High Court or Court of Session regarding bail and setting aside or modifying bail conditions. Verify verbatim text at the official link.",
  },
  {
    key: "bnss-35",
    title: "Bharatiya Nagarik Suraksha Sanhita, 2023 (BNSS)",
    section: "Section 35",
    source_url: "https://www.indiacode.nic.in/",
    excerpt:
      "Reference summary: Circumstances when police may arrest without warrant and notice of appearance requirements (BNSS counterpart to CrPC Sections 41 and 41A). Verify verbatim text at the official link.",
  },
  {
    key: "bnss-187",
    title: "Bharatiya Nagarik Suraksha Sanhita, 2023 (BNSS)",
    section: "Section 187",
    source_url: "https://www.indiacode.nic.in/",
    excerpt:
      "Reference summary: Procedure when investigation cannot be completed within 24 hours, governing remand custody and statutory/default bail timelines (BNSS counterpart to CrPC Section 167). Verify verbatim text at the official link.",
  },
  {
    key: "bnss-478",
    title: "Bharatiya Nagarik Suraksha Sanhita, 2023 (BNSS)",
    section: "Section 478",
    source_url: "https://www.indiacode.nic.in/",
    excerpt:
      "Reference summary: Bail provisions in bailable offences (BNSS counterpart to CrPC Section 436). Verify verbatim text at the official link.",
  },
  {
    key: "bnss-480",
    title: "Bharatiya Nagarik Suraksha Sanhita, 2023 (BNSS)",
    section: "Section 480",
    source_url: "https://www.indiacode.nic.in/",
    excerpt:
      "Reference summary: Bail by a court other than High Court or Court of Session in non-bailable offences (BNSS counterpart to CrPC Section 437). Verify verbatim text at the official link.",
  },
  {
    key: "bnss-482",
    title: "Bharatiya Nagarik Suraksha Sanhita, 2023 (BNSS)",
    section: "Section 482",
    source_url: "https://www.indiacode.nic.in/",
    excerpt:
      "Reference summary: Pre-arrest (anticipatory) bail by High Court or Court of Session (BNSS counterpart to CrPC Section 438). Verify verbatim text at the official link.",
  },
  {
    key: "bnss-483",
    title: "Bharatiya Nagarik Suraksha Sanhita, 2023 (BNSS)",
    section: "Section 483",
    source_url: "https://www.indiacode.nic.in/",
    excerpt:
      "Reference summary: Special powers of High Court or Court of Session regarding bail (BNSS counterpart to CrPC Section 439). Verify verbatim text at the official link.",
  },
  {
    key: "ipc-379",
    title: "Indian Penal Code, 1860 (IPC)",
    section: "Section 379",
    source_url: "https://www.indiacode.nic.in/",
    excerpt:
      "Reference summary: Punishment for theft. Verify classification, bailability, and verbatim text against the official schedule at the link.",
  },
  {
    key: "ipc-411",
    title: "Indian Penal Code, 1860 (IPC)",
    section: "Section 411",
    source_url: "https://www.indiacode.nic.in/",
    excerpt:
      "Reference summary: Dishonestly receiving stolen property. Verify classification, bailability, and verbatim text against the official schedule at the link.",
  },
  {
    key: "bns-303",
    title: "Bharatiya Nyaya Sanhita, 2023 (BNS)",
    section: "Section 303",
    source_url: "https://www.indiacode.nic.in/",
    excerpt:
      "Reference summary: Theft and punishment provisions under the BNS (corresponding to IPC Section 379). Verify verbatim text at the official link.",
  },
  {
    key: "bns-317",
    title: "Bharatiya Nyaya Sanhita, 2023 (BNS)",
    section: "Section 317",
    source_url: "https://www.indiacode.nic.in/",
    excerpt:
      "Reference summary: Stolen property provisions under the BNS (corresponding to IPC Section 411). Verify verbatim text at the official link.",
  },
];

export function seedDefaultStatutes(data: LawLensStore, importedBy: string): number {
  const existing = new Set(
    data.law_texts.map((l) => `${l.title.toLowerCase()}::${l.section.toLowerCase()}`)
  );
  const stamp = nowIso();
  let added = 0;

  for (const s of BUILTIN_STATUTES) {
    const key = `${s.title.toLowerCase()}::${s.section.toLowerCase()}`;
    if (existing.has(key)) continue;
    const row: LawText = {
      id: makeId("law"),
      title: s.title,
      section: s.section,
      source_url: s.source_url,
      excerpt: s.excerpt,
      imported_by: importedBy,
      imported_at: stamp,
      origin: "builtin",
    };
    data.law_texts.push(row);
    existing.add(key);
    added += 1;
  }
  return added;
}
