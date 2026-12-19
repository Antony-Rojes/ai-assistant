import fs from "node:fs";
import path from "node:path";
import express from "express";
import multer from "multer";
import * as auth from "./server/auth.ts";
import { buildBailFactorReport } from "./server/bailFactors.ts";
import * as config from "./server/config.ts";
import { buildEventChains } from "./server/deterministic.ts";
import * as exporter from "./server/exporter.ts";
import * as extractor from "./server/extractor.ts";
import { FILING_TYPE_LIST, resolveFilingType } from "./server/filingTypes.ts";
import * as qa from "./server/qa.ts";
import { runBailReadiness } from "./server/readiness.ts";
import { seedSampleMatter } from "./server/sampleSeed.ts";
import { seedDefaultStatutes } from "./server/statuteSeed.ts";
import * as store from "./server/store.ts";
import type { CaseDocument, LawText, Matter } from "./server/types.ts";
import { generateBailWorksheet } from "./server/worksheet.ts";

const app = express();
app.use(express.json({ limit: "2mb" }));
app.use("/static", express.static(config.FRONTEND_DIR));

const upload = multer({
  dest: config.UPLOAD_DIR,
  limits: { fileSize: config.MAX_UPLOAD_MB * 1024 * 1024 },
});

function docSummary(d: CaseDocument) {
  return {
    doc_id: d.doc_id,
    filename: d.filename,
    uploaded_at: d.uploaded_at,
    uploaded_by: d.uploaded_by,
    page_count: d.page_count,
    ocr_pages: d.ocr_pages,
    document_type: d.document_type,
    chunk_count: d.chunks.length,
    facts: d.facts,
    unverified_facts: d.unverified_facts,
    extraction_method: d.extraction_method,
  };
}

function matterSummary(m: Matter) {
  const highConflicts =
    m.readiness?.contradictions.items.filter((c) => c.severity === "high").length || 0;
  return {
    id: m.id,
    title: m.title,
    case_number: m.case_number,
    court: m.court,
    police_station: m.police_station,
    sections: m.sections,
    filing_type: m.filing_type || m.readiness?.draft_type || "bail_application",
    status: m.status,
    owner_id: m.owner_id,
    assigned_to_ids: m.assigned_to_ids,
    doc_count: m.documents.length,
    fact_count: m.documents.reduce((sum, d) => sum + Object.keys(d.facts).length, 0),
    readiness_done: Boolean(m.readiness),
    readiness_pct: m.readiness?.readiness.percent ?? null,
    conflict_count: m.readiness?.contradictions.items.length ?? 0,
    high_conflict_count: highConflicts,
    worksheet_status: m.worksheet?.approval.status ?? null,
    worksheet_label: m.worksheet?.label ?? null,
    created_at: m.created_at,
    updated_at: m.updated_at,
  };
}

function matterDetail(m: Matter) {
  return {
    ...matterSummary(m),
    documents: m.documents.map(docSummary),
    readiness: m.readiness,
    events: m.events,
    bail_factors: m.bail_factors || null,
    worksheet: m.worksheet,
    questions: m.questions,
    audit_log: m.audit_log,
  };
}

function findAuthorizedMatter(
  req: express.Request,
  res: express.Response
): { data: ReturnType<typeof store.loadStore>; matter: Matter } | null {
  const data = store.loadStore();
  const matter = data.matters.find((m) => m.id === req.params.matterId);
  if (!matter) {
    res.status(404).json({ error: "Matter not found." });
    return null;
  }
  if (!req.auth || !store.canAccessMatter(matter, req.auth.member)) {
    res.status(403).json({ error: "You do not have access to this matter." });
    return null;
  }
  return { data, matter };
}

// ---------- Public app shell & auth bootstrap ----------

app.get("/", (_req, res) => {
  res.sendFile(path.join(config.FRONTEND_DIR, "index.html"));
});

app.get("/api/status", (_req, res) => {
  const data = store.loadStore();
  res.json({
    setup_required: !data.chamber || data.members.length === 0,
    chamber_name: data.chamber?.name || null,
    seat_limit: data.chamber?.seat_limit || config.DEFAULT_SEAT_LIMIT,
    open_matter_cap: data.chamber?.open_matter_cap || config.DEFAULT_OPEN_MATTER_CAP,
    filing_types: FILING_TYPE_LIST,
  });
});

app.get("/api/filing-types", auth.requireAuth, (_req, res) => {
  res.json({ filing_types: FILING_TYPE_LIST });
});

app.post("/api/setup", async (req, res) => {
  try {
    const data = store.loadStore();
    if (data.chamber && data.members.length > 0) {
      res.status(409).json({ error: "Chamber is already configured. Please sign in." });
      return;
    }

    const chamberName = String(req.body?.chamber_name || "").trim().slice(0, 120);
    const name = String(req.body?.name || "").trim().slice(0, 100);
    const email = String(req.body?.email || "").trim().toLowerCase().slice(0, 160);
    const password = String(req.body?.password || "");
    const loadSample = req.body?.load_sample !== false;

    if (!chamberName || !name || !email || !email.includes("@") || password.length < 6) {
      res.status(400).json({
        error: "Enter chamber name, advocate name, valid email, and a password of at least 6 characters.",
      });
      return;
    }

    const { hash, salt } = auth.hashPassword(password);
    const advocate = {
      id: store.makeId("mem"),
      name,
      email,
      role: "signing_advocate" as const,
      status: "active" as const,
      password_hash: hash,
      salt,
      invite_token_hash: null,
      invite_expires_at: null,
      invited_by: null,
      created_at: store.nowIso(),
    };

    data.chamber = {
      name: chamberName,
      seat_limit: config.DEFAULT_SEAT_LIMIT,
      open_matter_cap: config.DEFAULT_OPEN_MATTER_CAP,
      created_at: store.nowIso(),
    };
    data.members = [advocate];
    store.pushChamberAudit(
      data,
      advocate,
      "Chamber created",
      `${chamberName} initialized by signing advocate ${name}.`
    );

    const statuteCount = seedDefaultStatutes(data, "Law Lens Reference Library");
    if (statuteCount > 0) {
      store.pushChamberAudit(
        data,
        advocate,
        "Loaded default statutes",
        `Seeded ${statuteCount} reference summaries (Constitution, CrPC, BNSS, IPC, BNS) with official source links.`
      );
    }

    if (loadSample) {
      const sample = await seedSampleMatter(data, advocate);
      if (sample) {
        store.pushChamberAudit(
          data,
          advocate,
          "Sample matter loaded",
          `Loaded ${sample.title} (${sample.case_number}) from 3 real PDF files.`
        );
      }
    }

    store.saveStore(data);
    const token = auth.createSessionToken(advocate);
    res.status(201).json({
      token,
      member: auth.toSafeMember(advocate),
      chamber: data.chamber,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post("/api/auth/login", (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  if (!email || !password) {
    res.status(400).json({ error: "Email and password are required." });
    return;
  }

  const data = store.loadStore();
  const member = data.members.find((m) => m.email === email && m.status === "active");
  if (!member || !member.salt || !member.password_hash) {
    res.status(401).json({ error: "Invalid email or password." });
    return;
  }
  if (!auth.verifyPassword(password, member.salt, member.password_hash)) {
    res.status(401).json({ error: "Invalid email or password." });
    return;
  }

  const token = auth.createSessionToken(member);
  res.json({
    token,
    member: auth.toSafeMember(member),
    chamber: data.chamber,
  });
});

app.post("/api/auth/accept-invite", (req, res) => {
  const tokenInput = String(req.body?.invite_token || "").trim();
  const name = String(req.body?.name || "").trim().slice(0, 100);
  const password = String(req.body?.password || "");
  if (!tokenInput || !name || password.length < 6) {
    res.status(400).json({
      error: "Invite token, full name, and a password of at least 6 characters are required.",
    });
    return;
  }

  const data = store.loadStore();
  const hashed = auth.hashToken(tokenInput);
  const member = data.members.find(
    (m) => m.status === "invited" && m.invite_token_hash === hashed
  );
  if (!member) {
    res.status(404).json({ error: "Invite token is invalid or already used." });
    return;
  }
  if (member.invite_expires_at && new Date(member.invite_expires_at).getTime() < Date.now()) {
    res.status(410).json({ error: "Invite token has expired. Ask the signing advocate to re-invite." });
    return;
  }

  const { hash, salt } = auth.hashPassword(password);
  member.name = name;
  member.password_hash = hash;
  member.salt = salt;
  member.status = "active";
  member.invite_token_hash = null;
  member.invite_expires_at = null;
  store.pushChamberAudit(data, member, "Junior joined", `${name} (${member.email}) accepted chamber invite.`);
  store.saveStore(data);

  const sessionToken = auth.createSessionToken(member);
  res.json({
    token: sessionToken,
    member: auth.toSafeMember(member),
    chamber: data.chamber,
  });
});

app.get("/api/auth/me", auth.requireAuth, (req, res) => {
  const data = store.loadStore();
  res.json({
    member: auth.toSafeMember(req.auth!.member),
    chamber: data.chamber,
    open_matters: store.openMatterCount(data),
    active_seats: data.members.length,
  });
});

// ---------- Chamber controls ----------

app.get("/api/chamber/members", auth.requireAuth, (req, res) => {
  const data = store.loadStore();
  const isAdv = req.auth!.member.role === "signing_advocate";
  const members = isAdv
    ? data.members.map(auth.toSafeMember)
    : data.members
        .filter((m) => m.id === req.auth!.member.id || m.role === "signing_advocate")
        .map(auth.toSafeMember);
  res.json({
    chamber: data.chamber,
    members,
    seat_limit: data.chamber?.seat_limit || config.DEFAULT_SEAT_LIMIT,
    seats_used: data.members.length,
    open_matters: store.openMatterCount(data),
    open_matter_cap: data.chamber?.open_matter_cap || config.DEFAULT_OPEN_MATTER_CAP,
  });
});

app.post("/api/chamber/invite", auth.requireAuth, auth.requireSigningAdvocate, (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase().slice(0, 160);
  const name = String(req.body?.name || "").trim().slice(0, 100) || email.split("@")[0];
  if (!email || !email.includes("@")) {
    res.status(400).json({ error: "Enter a valid junior email address." });
    return;
  }

  const data = store.loadStore();
  const seatLimit = data.chamber?.seat_limit || config.DEFAULT_SEAT_LIMIT;
  if (data.members.length >= seatLimit) {
    res.status(409).json({ error: `Seat cap reached (${seatLimit} seats).` });
    return;
  }
  if (data.members.some((m) => m.email === email)) {
    res.status(409).json({ error: "A member with that email is already in this chamber." });
    return;
  }

  const { token, tokenHash, expiresAt } = auth.createInviteToken();
  const junior = {
    id: store.makeId("mem"),
    name,
    email,
    role: "junior" as const,
    status: "invited" as const,
    password_hash: null,
    salt: null,
    invite_token_hash: tokenHash,
    invite_expires_at: expiresAt,
    invited_by: req.auth!.member.name,
    created_at: store.nowIso(),
  };

  data.members.push(junior);
  store.pushChamberAudit(
    data,
    req.auth!.member,
    "Invited junior",
    `Invited ${email} to join as Junior Advocate.`
  );
  store.saveStore(data);

  res.status(201).json({
    member: auth.toSafeMember(junior),
    invite_token: token,
    expires_at: expiresAt,
  });
});

app.get("/api/chamber/audit", auth.requireAuth, auth.requireSigningAdvocate, (_req, res) => {
  const data = store.loadStore();
  const combined = [
    ...data.chamber_audit_log.map((a) => ({ ...a, matter_title: "Chamber" })),
    ...data.matters.flatMap((m) =>
      m.audit_log.map((a) => ({ ...a, matter_id: m.id, matter_title: m.title }))
    ),
  ].sort((a, b) => (b.at > a.at ? 1 : -1));
  res.json({ entries: combined.slice(0, 200) });
});

// ---------- Chamber Law Library ----------

app.get("/api/law", auth.requireAuth, (_req, res) => {
  const data = store.loadStore();
  res.json({ law_texts: data.law_texts });
});

app.post("/api/law", auth.requireAuth, auth.requireSigningAdvocate, (req, res) => {
  const title = String(req.body?.title || "").trim().slice(0, 160);
  const section = String(req.body?.section || "").trim().slice(0, 80);
  const sourceUrl = String(req.body?.source_url || "").trim().slice(0, 500);
  const excerpt = String(req.body?.excerpt || "").trim().slice(0, 4000);

  if (!title || !section || !excerpt) {
    res.status(400).json({ error: "Title, section, and statutory text excerpt are required." });
    return;
  }
  if (sourceUrl && !store.isSafeHttpUrl(sourceUrl)) {
    res.status(400).json({ error: "Source URL must start with http:// or https://." });
    return;
  }

  const data = store.loadStore();
  const law: LawText = {
    id: store.makeId("law"),
    title,
    section,
    source_url: sourceUrl,
    excerpt,
    imported_by: req.auth!.member.name,
    imported_at: store.nowIso(),
    origin: "chamber",
  };
  data.law_texts.unshift(law);
  store.pushChamberAudit(data, req.auth!.member, "Imported law text", `${title} — ${section}`);
  store.saveStore(data);
  res.status(201).json({ law_text: law });
});

app.post("/api/law/seed-defaults", auth.requireAuth, auth.requireSigningAdvocate, (req, res) => {
  const data = store.loadStore();
  const added = seedDefaultStatutes(data, "Law Lens Reference Library");
  if (added > 0) {
    store.pushChamberAudit(
      data,
      req.auth!.member,
      "Loaded default statutes",
      `Added ${added} missing statute reference summaries.`
    );
    store.saveStore(data);
  }
  res.json({ added, law_texts: data.law_texts });
});

app.delete("/api/law/:lawId", auth.requireAuth, auth.requireSigningAdvocate, (req, res) => {
  const data = store.loadStore();
  const idx = data.law_texts.findIndex((l) => l.id === req.params.lawId);
  if (idx === -1) {
    res.status(404).json({ error: "Law text not found." });
    return;
  }
  const [removed] = data.law_texts.splice(idx, 1);
  store.pushChamberAudit(
    data,
    req.auth!.member,
    "Removed law text",
    `${removed.title} — ${removed.section}`
  );
  store.saveStore(data);
  res.json({ ok: true });
});

// ---------- Matter Vault ----------

app.get("/api/matters", auth.requireAuth, (req, res) => {
  const data = store.loadStore();
  const visible = data.matters
    .filter((m) => store.canAccessMatter(m, req.auth!.member))
    .sort((a, b) => (b.updated_at > a.updated_at ? 1 : -1))
    .map(matterSummary);
  res.json({
    matters: visible,
    open_matters: store.openMatterCount(data),
    open_matter_cap: data.chamber?.open_matter_cap || config.DEFAULT_OPEN_MATTER_CAP,
  });
});

app.post("/api/matters", auth.requireAuth, (req, res) => {
  const title = String(req.body?.title || "").trim().slice(0, 160);
  const caseNumber = String(req.body?.case_number || "").trim().slice(0, 80);
  const court = String(req.body?.court || "").trim().slice(0, 160);
  const policeStation = String(req.body?.police_station || "").trim().slice(0, 120);
  const sections = String(req.body?.sections || "").trim().slice(0, 120);

  if (!title) {
    res.status(400).json({ error: "Matter title is required (e.g. State vs. Accused Name)." });
    return;
  }

  const data = store.loadStore();
  const cap = data.chamber?.open_matter_cap || config.DEFAULT_OPEN_MATTER_CAP;
  if (store.openMatterCount(data) >= cap) {
    res.status(409).json({ error: `Open matter cap reached (${cap}). Archive a closed matter first.` });
    return;
  }

  const spec = resolveFilingType(req.body?.filing_type);
  const matter: Matter = {
    id: store.makeId("mtr"),
    title,
    case_number: caseNumber,
    court,
    police_station: policeStation,
    sections,
    filing_type: spec.id,
    status: "intake",
    owner_id: req.auth!.member.id,
    assigned_to_ids: [req.auth!.member.id],
    doc_counter: 0,
    created_at: store.nowIso(),
    updated_at: store.nowIso(),
    documents: [],
    readiness: null,
    events: null,
    bail_factors: null,
    worksheet: null,
    questions: [],
    audit_log: [],
  };

  store.pushMatterAudit(matter, req.auth!.member, "Matter created", `Opened ${title}${caseNumber ? ` (${caseNumber})` : ""}.`);
  data.matters.unshift(matter);
  store.saveStore(data);
  res.status(201).json({ matter: matterDetail(matter) });
});

app.get("/api/matters/:matterId", auth.requireAuth, (req, res) => {
  const ctx = findAuthorizedMatter(req, res);
  if (!ctx) return;
  res.json({ matter: matterDetail(ctx.matter) });
});

app.post(
  "/api/matters/:matterId/assign",
  auth.requireAuth,
  auth.requireSigningAdvocate,
  (req, res) => {
    const ctx = findAuthorizedMatter(req, res);
    if (!ctx) return;
    const rawIds = Array.isArray(req.body?.member_ids) ? req.body.member_ids.map(String) : [];
    const validIds = new Set(ctx.data.members.map((m) => m.id));
    const filtered = rawIds.filter((id) => validIds.has(id));
    // Always keep signing advocate / owner assigned
    if (!filtered.includes(ctx.matter.owner_id)) filtered.push(ctx.matter.owner_id);
    ctx.matter.assigned_to_ids = Array.from(new Set(filtered));
    const names = ctx.matter.assigned_to_ids
      .map((id) => ctx.data.members.find((m) => m.id === id)?.name || id)
      .join(", ");
    store.pushMatterAudit(ctx.matter, req.auth!.member, "Assignment updated", `Assigned to: ${names}`);
    store.saveStore(ctx.data);
    res.json({ matter: matterDetail(ctx.matter) });
  }
);

app.post(
  "/api/matters/:matterId/archive",
  auth.requireAuth,
  auth.requireSigningAdvocate,
  (req, res) => {
    const ctx = findAuthorizedMatter(req, res);
    if (!ctx) return;
    const archive = req.body?.archive !== false;
    ctx.matter.status = archive
      ? "archived"
      : ctx.matter.worksheet?.approval.status === "approved"
      ? "approved"
      : ctx.matter.readiness
      ? "readiness_checked"
      : "intake";
    store.pushMatterAudit(
      ctx.matter,
      req.auth!.member,
      archive ? "Matter archived" : "Matter reopened",
      `Status changed to ${ctx.matter.status}.`
    );
    store.saveStore(ctx.data);
    res.json({ matter: matterDetail(ctx.matter) });
  }
);

// ---------- Documents & Cited Fact Record ----------

app.post(
  "/api/matters/:matterId/documents",
  auth.requireAuth,
  upload.single("file"),
  async (req, res) => {
    const ctx = findAuthorizedMatter(req, res);
    const file = req.file;
    if (!ctx) {
      if (file) fs.rmSync(file.path, { force: true });
      return;
    }
    if (!file || !file.originalname) {
      res.status(400).json({ error: "No PDF file received." });
      return;
    }
    if (!file.originalname.toLowerCase().endsWith(".pdf")) {
      fs.rmSync(file.path, { force: true });
      res.status(400).json({ error: "Only PDF files are supported." });
      return;
    }

    const safeName = store.secureFilename(file.originalname);
    const matterDir = store.resolveInside(config.UPLOAD_DIR, ctx.matter.id);
    fs.mkdirSync(matterDir, { recursive: true });
    let finalPath: string | null = null;

    try {
      const sha = extractor.fileHash(file.path);
      const dup = ctx.matter.documents.find((d) => d.file_hash === sha);
      if (dup) {
        fs.rmSync(file.path, { force: true });
        res.json({
          duplicate: true,
          doc_id: dup.doc_id,
          message: `${safeName} is already uploaded in this matter as ${dup.doc_id}.`,
          matter: matterDetail(ctx.matter),
        });
        return;
      }

      ctx.matter.doc_counter += 1;
      const docId = `doc${ctx.matter.doc_counter}`;
      finalPath = store.resolveInside(matterDir, `${docId}_${safeName}`);
      fs.renameSync(file.path, finalPath);

      const doc = await extractor.processPdf(
        finalPath,
        docId,
        safeName,
        sha,
        req.auth!.member.name
      );
      ctx.matter.documents.push(doc);

      // Update blank matter metadata if extracted
      if (!ctx.matter.case_number && doc.facts.fir_number) {
        ctx.matter.case_number = `FIR ${doc.facts.fir_number.value}`;
      }
      if (!ctx.matter.court && doc.facts.court) {
        ctx.matter.court = doc.facts.court.value;
      }
      if (!ctx.matter.police_station && doc.facts.police_station) {
        ctx.matter.police_station = doc.facts.police_station.value;
      }
      if (!ctx.matter.sections && doc.facts.sections_of_law) {
        ctx.matter.sections = doc.facts.sections_of_law.value;
      }

      // New evidence invalidates prior readiness, event chains, bail factor check, and worksheet approval
      ctx.matter.readiness = null;
      ctx.matter.events = null;
      ctx.matter.bail_factors = null;
      ctx.matter.worksheet = null;
      ctx.matter.status = "intake";

      store.pushMatterAudit(
        ctx.matter,
        req.auth!.member,
        "Uploaded PDF",
        `${safeName} (${docId}, ${doc.page_count} p., ${Object.keys(doc.facts).length} quote-verified facts via ${doc.extraction_method}).`
      );
      store.saveStore(ctx.data);

      res.status(201).json({
        duplicate: false,
        document: docSummary(doc),
        matter: matterDetail(ctx.matter),
      });
    } catch (err) {
      fs.rmSync(file.path, { force: true });
      if (finalPath) fs.rmSync(finalPath, { force: true });
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  }
);

app.get("/api/matters/:matterId/chunks/:chunkId", auth.requireAuth, (req, res) => {
  const ctx = findAuthorizedMatter(req, res);
  if (!ctx) return;
  const chunkId = req.params.chunkId;
  for (const doc of ctx.matter.documents) {
    for (let i = 0; i < doc.chunks.length; i++) {
      const c = doc.chunks[i];
      if (c.chunk_id === chunkId) {
        res.json({
          matter_id: ctx.matter.id,
          doc_id: doc.doc_id,
          filename: doc.filename,
          chunk: c,
          before: i > 0 ? doc.chunks[i - 1] : null,
          after: i + 1 < doc.chunks.length ? doc.chunks[i + 1] : null,
        });
        return;
      }
    }
  }
  res.status(404).json({ error: `Passage ${chunkId} not found in this matter.` });
});

app.get("/api/matters/:matterId/documents/:docId/pdf", auth.requireAuth, (req, res) => {
  const ctx = findAuthorizedMatter(req, res);
  if (!ctx) return;
  const doc = ctx.matter.documents.find((d) => d.doc_id === req.params.docId);
  if (!doc) {
    res.status(404).json({ error: "Document not found in this matter." });
    return;
  }
  const pdfPath = store.resolveInside(
    config.UPLOAD_DIR,
    ctx.matter.id,
    `${doc.doc_id}_${store.secureFilename(doc.filename)}`
  );
  if (!fs.existsSync(pdfPath)) {
    res.status(404).json({ error: "Original PDF file is unavailable on disk." });
    return;
  }
  res.type("application/pdf").sendFile(pdfPath);
});

// ---------- Readiness Gate & Event Possibilities ----------

app.post("/api/matters/:matterId/readiness", auth.requireAuth, async (req, res) => {
  const ctx = findAuthorizedMatter(req, res);
  if (!ctx) return;
  try {
    const spec = resolveFilingType(
      req.body?.draft_type || ctx.matter.filing_type || "bail_application"
    );
    const prevType = ctx.matter.readiness?.draft_type;
    const report = await runBailReadiness(ctx.matter.documents, false, spec.id);
    ctx.matter.filing_type = spec.id;
    ctx.matter.readiness = report;
    ctx.matter.events = buildEventChains(
      ctx.matter.documents,
      report.contradictions.items
    );
    ctx.matter.bail_factors = buildBailFactorReport(ctx.matter, ctx.data.law_texts);
    if (prevType && prevType !== spec.id && ctx.matter.worksheet?.draft_type !== spec.id) {
      ctx.matter.worksheet = null;
    }
    if (ctx.matter.status === "intake") ctx.matter.status = "readiness_checked";
    store.pushMatterAudit(
      ctx.matter,
      req.auth!.member,
      "Readiness checked",
      `${spec.label}: ${report.readiness.required_found}/${report.readiness.required_total} required fields found; ${report.contradictions.items.length} conflict(s); ${ctx.matter.events.chains.length} event chain(s).`
    );
    store.saveStore(ctx.data);
    res.json({ matter: matterDetail(ctx.matter) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post("/api/matters/:matterId/bail-check", auth.requireAuth, (req, res) => {
  const ctx = findAuthorizedMatter(req, res);
  if (!ctx) return;
  try {
    const report = buildBailFactorReport(ctx.matter, ctx.data.law_texts);
    ctx.matter.bail_factors = report;
    store.pushMatterAudit(
      ctx.matter,
      req.auth!.member,
      "Bail factors checked",
      `${report.counts.favorable} favorable, ${report.counts.attention} to address, ${report.counts.missing} missing.`
    );
    store.saveStore(ctx.data);
    res.json({ matter: matterDetail(ctx.matter) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post("/api/matters/:matterId/events", auth.requireAuth, (req, res) => {
  const ctx = findAuthorizedMatter(req, res);
  if (!ctx) return;
  if (!ctx.matter.documents.length) {
    res.status(400).json({ error: "Upload PDFs to this matter first." });
    return;
  }
  const conflicts = ctx.matter.readiness?.contradictions.items || [];
  ctx.matter.events = buildEventChains(ctx.matter.documents, conflicts);
  store.pushMatterAudit(
    ctx.matter,
    req.auth!.member,
    "Event chains rebuilt",
    `${ctx.matter.events.chains.length} quoted possibility chain(s).`
  );
  store.saveStore(ctx.data);
  res.json({ matter: matterDetail(ctx.matter) });
});

// ---------- Bail Worksheet, Advocate Approval & DOCX/PDF Export ----------

app.post("/api/matters/:matterId/worksheet", auth.requireAuth, async (req, res) => {
  const ctx = findAuthorizedMatter(req, res);
  if (!ctx) return;
  if (!ctx.matter.readiness) {
    res.status(409).json({
      error: "Run the Readiness Gate on this matter before opening the filing worksheet.",
    });
    return;
  }
  try {
    const instructions = String(req.body?.instructions || "").slice(0, 1500);
    const requestedType = req.body?.draft_type || ctx.matter.readiness.draft_type;
    const worksheet = await generateBailWorksheet(
      ctx.matter,
      instructions,
      req.auth!.member.name,
      requestedType
    );
    ctx.matter.worksheet = worksheet;
    ctx.matter.status = "drafting";
    store.pushMatterAudit(
      ctx.matter,
      req.auth!.member,
      "Worksheet drafted",
      `${worksheet.label}: ${worksheet.sentences.length} sentences (${worksheet.source}; ${worksheet.validation.fabrications_left} fabrications left).`
    );
    store.saveStore(ctx.data);
    res.json({ matter: matterDetail(ctx.matter) });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.patch(
  "/api/matters/:matterId/worksheet/sentences/:sentenceId",
  auth.requireAuth,
  (req, res) => {
    const ctx = findAuthorizedMatter(req, res);
    if (!ctx) return;
    const ws = ctx.matter.worksheet;
    if (!ws) {
      res.status(404).json({ error: "Bail worksheet has not been drafted yet." });
      return;
    }
    const sentence = ws.sentences.find((s) => s.id === req.params.sentenceId);
    if (!sentence) {
      res.status(404).json({ error: "Sentence not found." });
      return;
    }

    const newText =
      typeof req.body?.text === "string" ? req.body.text.trim().slice(0, 1200) : undefined;
    const requestedState = req.body?.review_state as "pending" | "accepted" | "edited" | undefined;

    if (newText !== undefined && newText !== sentence.text) {
      if (!sentence.original_text) sentence.original_text = sentence.text;
      sentence.text = newText;
      sentence.review_state = "edited";
      sentence.edited_by = req.auth!.member.name;
      sentence.edited_at = store.nowIso();
      sentence.approved = false;
      sentence.approved_by = null;
      sentence.approved_at = null;
      // Editing invalidates prior final approval until re-approved
      if (ws.approval.status === "approved") {
        ws.approval.status = "draft";
        ws.approval.approved_by = null;
        ws.approval.approved_by_name = null;
        ws.approval.approved_at = null;
        ctx.matter.status = "drafting";
      }
      store.pushMatterAudit(
        ctx.matter,
        req.auth!.member,
        "Edited worksheet sentence",
        `Updated sentence in "${sentence.section_heading}".`
      );
    } else if (
      requestedState === "accepted" ||
      requestedState === "pending" ||
      requestedState === "edited"
    ) {
      sentence.review_state = requestedState;
      sentence.edited_by = req.auth!.member.name;
      sentence.edited_at = store.nowIso();
      store.pushMatterAudit(
        ctx.matter,
        req.auth!.member,
        `Sentence marked ${requestedState}`,
        `Section "${sentence.section_heading}".`
      );
    }

    store.saveStore(ctx.data);
    res.json({ matter: matterDetail(ctx.matter) });
  }
);

app.post("/api/matters/:matterId/worksheet/submit", auth.requireAuth, (req, res) => {
  const ctx = findAuthorizedMatter(req, res);
  if (!ctx) return;
  const ws = ctx.matter.worksheet;
  if (!ws) {
    res.status(404).json({ error: "Draft the bail worksheet first." });
    return;
  }
  ws.approval.status = "awaiting_approval";
  ws.approval.submitted_by = req.auth!.member.name;
  ws.approval.submitted_at = store.nowIso();
  ctx.matter.status = "awaiting_approval";
  store.pushMatterAudit(
    ctx.matter,
    req.auth!.member,
    "Submitted for approval",
    `Bail worksheet submitted by ${req.auth!.member.name} for signing advocate review.`
  );
  store.saveStore(ctx.data);
  res.json({ matter: matterDetail(ctx.matter) });
});

app.post(
  "/api/matters/:matterId/worksheet/approve",
  auth.requireAuth,
  auth.requireSigningAdvocate,
  (req, res) => {
    const ctx = findAuthorizedMatter(req, res);
    if (!ctx) return;
    const ws = ctx.matter.worksheet;
    if (!ws) {
      res.status(404).json({ error: "Draft the bail worksheet first." });
      return;
    }

    const note = String(req.body?.note || "").trim().slice(0, 500);
    const stamp = store.nowIso();
    for (const s of ws.sentences) {
      s.approved = true;
      s.approved_by = req.auth!.member.name;
      s.approved_at = stamp;
      if (s.review_state === "pending") s.review_state = "accepted";
    }
    ws.approval = {
      status: "approved",
      submitted_by: ws.approval.submitted_by || req.auth!.member.name,
      submitted_at: ws.approval.submitted_at || stamp,
      approved_by: req.auth!.member.id,
      approved_by_name: req.auth!.member.name,
      approved_at: stamp,
      approval_note: note || null,
    };
    ctx.matter.status = "approved";
    store.pushMatterAudit(
      ctx.matter,
      req.auth!.member,
      "Approved for export",
      `Signing advocate ${req.auth!.member.name} approved all ${ws.sentences.length} worksheet sentences.`
    );
    store.saveStore(ctx.data);
    res.json({ matter: matterDetail(ctx.matter) });
  }
);

app.get(
  "/api/matters/:matterId/worksheet/export/docx",
  auth.requireAuth,
  async (req, res) => {
    const ctx = findAuthorizedMatter(req, res);
    if (!ctx) return;
    if (!ctx.matter.worksheet || ctx.matter.worksheet.approval.status !== "approved") {
      res.status(409).json({
        error: "Signing advocate approval is required before exporting the bail worksheet.",
      });
      return;
    }
    try {
      const buf = await exporter.exportWorksheetDocx(ctx.matter);
      const labelSlug = (ctx.matter.worksheet.draft_type || "bail_application").replace(/_/g, "_");
      store.pushMatterAudit(
        ctx.matter,
        req.auth!.member,
        "Exported DOCX",
        `Downloaded approved ${ctx.matter.worksheet.label || "worksheet"} (.docx).`
      );
      store.saveStore(ctx.data);
      const safeTitle = store.secureFilename(`${ctx.matter.title}_${labelSlug}.docx`);
      res
        .status(200)
        .setHeader(
          "Content-Type",
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        )
        .setHeader("Content-Disposition", `attachment; filename="${safeTitle}"`)
        .send(buf);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  }
);

app.get(
  "/api/matters/:matterId/worksheet/export/pdf",
  auth.requireAuth,
  async (req, res) => {
    const ctx = findAuthorizedMatter(req, res);
    if (!ctx) return;
    if (!ctx.matter.worksheet || ctx.matter.worksheet.approval.status !== "approved") {
      res.status(409).json({
        error: "Signing advocate approval is required before exporting the bail worksheet.",
      });
      return;
    }
    try {
      const buf = await exporter.exportWorksheetPdf(ctx.matter);
      const labelSlug = (ctx.matter.worksheet.draft_type || "bail_application").replace(/_/g, "_");
      store.pushMatterAudit(
        ctx.matter,
        req.auth!.member,
        "Exported PDF",
        `Downloaded approved ${ctx.matter.worksheet.label || "worksheet"} (.pdf).`
      );
      store.saveStore(ctx.data);
      const safeTitle = store.secureFilename(`${ctx.matter.title}_${labelSlug}.pdf`);
      res
        .status(200)
        .setHeader("Content-Type", "application/pdf")
        .setHeader("Content-Disposition", `attachment; filename="${safeTitle}"`)
        .send(buf);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  }
);

// ---------- Question Box ----------

app.post("/api/matters/:matterId/ask", auth.requireAuth, async (req, res) => {
  const ctx = findAuthorizedMatter(req, res);
  if (!ctx) return;
  try {
    const question = String(req.body?.question || "").slice(0, 1000);
    const turn = await qa.askMatterQuestion(
      ctx.matter,
      question,
      ctx.data.law_texts,
      req.auth!.member.name
    );
    ctx.matter.questions.push(turn);
    store.pushMatterAudit(
      ctx.matter,
      req.auth!.member,
      "Question asked",
      `"${question.slice(0, 80)}"`
    );
    store.saveStore(ctx.data);
    res.json({ turn, matter: matterDetail(ctx.matter) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// Fallback
app.use((req, res) => {
  if (req.path.startsWith("/api/")) {
    res.status(404).json({ error: "API route not found." });
    return;
  }
  res.sendFile(path.join(config.FRONTEND_DIR, "index.html"));
});

app.listen(config.PORT, "0.0.0.0", () => {
  console.log(`Law Lens running at http://0.0.0.0:${config.PORT}`);
});
