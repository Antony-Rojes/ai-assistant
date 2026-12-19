import fs from "node:fs";
import path from "node:path";
import { buildBailFactorReport } from "./bailFactors.ts";
import * as config from "./config.ts";
import { buildEventChains } from "./deterministic.ts";
import * as extractor from "./extractor.ts";
import { runBailReadiness } from "./readiness.ts";
import { makeId, nowIso, pushMatterAudit, resolveInside } from "./store.ts";
import type { LawLensStore, Matter, Member } from "./types.ts";

/**
 * Seeds a real sample bail matter from the 3 actual PDFs in data/samples/
 * (FIR 214/2024, Arrest Memo, Remand Report — which contain a genuine
 * arrest-date conflict: 12.03.2024 vs 13.03.2024).
 */
export async function seedSampleMatter(
  data: LawLensStore,
  owner: Member
): Promise<Matter | null> {
  const sampleFiles = ["fir_214_2024.pdf", "arrest_memo.pdf", "remand_report.pdf"];
  const existingPaths = sampleFiles
    .map((f) => path.join(config.SAMPLES_DIR, f))
    .filter((p) => fs.existsSync(p));
  if (!existingPaths.length) return null;

  const matterId = makeId("mtr");
  const matterDir = resolveInside(config.UPLOAD_DIR, matterId);
  fs.mkdirSync(matterDir, { recursive: true });

  const matter: Matter = {
    id: matterId,
    title: "State vs. Ramesh Kumar Yadav",
    case_number: "FIR 214/2024",
    court: "Ld. Chief Judicial Magistrate, Prayagraj",
    police_station: "Civil Lines P.S.",
    sections: "Sections 379/411 IPC",
    filing_type: "bail_application",
    status: "readiness_checked",
    owner_id: owner.id,
    assigned_to_ids: [owner.id],
    doc_counter: 0,
    created_at: nowIso(),
    updated_at: nowIso(),
    documents: [],
    readiness: null,
    events: null,
    bail_factors: null,
    worksheet: null,
    questions: [],
    audit_log: [],
  };

  for (const srcPath of existingPaths) {
    const filename = path.basename(srcPath);
    matter.doc_counter += 1;
    const docId = `doc${matter.doc_counter}`;
    const destPath = resolveInside(matterDir, `${docId}_${filename}`);
    fs.copyFileSync(srcPath, destPath);
    const sha = extractor.fileHash(destPath);
    const doc = await extractor.processPdf(destPath, docId, filename, sha, owner.name, true);
    matter.documents.push(doc);
    pushMatterAudit(matter, owner, "Uploaded PDF", `${filename} (${doc.doc_id}, ${doc.page_count} p., ${Object.keys(doc.facts).length} facts quoted)`);
  }

  // Run deterministic readiness gate & event possibilities on the real sample PDFs
  matter.readiness = await runBailReadiness(matter.documents, true);
  pushMatterAudit(
    matter,
    owner,
    "Readiness checked",
    `${matter.readiness.readiness.required_found}/${matter.readiness.readiness.required_total} required fields found; ${matter.readiness.contradictions.items.length} conflict(s) flagged.`
  );

  matter.events = buildEventChains(
    matter.documents,
    matter.readiness.contradictions.items
  );
  pushMatterAudit(
    matter,
    owner,
    "Event chains built",
    `${matter.events.chains.length} possibility chain(s) generated from quoted passages.`
  );

  matter.bail_factors = buildBailFactorReport(matter, data.law_texts);
  pushMatterAudit(
    matter,
    owner,
    "Bail factors checked",
    `${matter.bail_factors.counts.favorable} favorable, ${matter.bail_factors.counts.attention} to address, ${matter.bail_factors.counts.missing} missing.`
  );

  data.matters.push(matter);
  return matter;
}
