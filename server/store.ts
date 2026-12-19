import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import * as config from "./config.ts";
import type { AuditEntry, LawLensStore, Matter, Member } from "./types.ts";

export function nowIso(): string {
  return new Date().toISOString().slice(0, 19) + "Z";
}

export function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(5).toString("hex")}`;
}

export function resolveInside(baseDir: string, ...segments: string[]): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, ...segments);
  if (
    resolvedTarget !== resolvedBase &&
    !resolvedTarget.startsWith(resolvedBase + path.sep)
  ) {
    throw new Error("Invalid file path.");
  }
  return resolvedTarget;
}

export function secureFilename(name: string): string {
  const base = path.basename(name || "document.pdf");
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/^_+/, "");
  return cleaned || "document.pdf";
}

export function isSafeHttpUrl(raw: string): boolean {
  const trimmed = (raw || "").trim();
  if (!trimmed) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function emptyStore(): LawLensStore {
  return {
    chamber: null,
    members: [],
    matters: [],
    law_texts: [],
    chamber_audit_log: [],
  };
}

export function loadStore(): LawLensStore {
  if (!fs.existsSync(config.STORE_PATH)) {
    const initial = emptyStore();
    saveStore(initial);
    return initial;
  }
  const raw = fs.readFileSync(config.STORE_PATH, "utf-8");
  return JSON.parse(raw) as LawLensStore;
}

export function saveStore(data: LawLensStore): void {
  fs.mkdirSync(config.CACHE_DIR, { recursive: true });
  const tmpPath = path.join(
    config.CACHE_DIR,
    `.law_lens_${crypto.randomBytes(6).toString("hex")}.tmp`
  );
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf-8");
  fs.renameSync(tmpPath, config.STORE_PATH);
}

export function makeAuditEntry(
  actor: Pick<Member, "id" | "name" | "role">,
  action: string,
  detail: string
): AuditEntry {
  return {
    id: makeId("aud"),
    at: nowIso(),
    actor_id: actor.id,
    actor_name: actor.name,
    actor_role: actor.role === "signing_advocate" ? "Signing Advocate" : "Junior",
    action,
    detail,
  };
}

export function pushMatterAudit(
  matter: Matter,
  actor: Pick<Member, "id" | "name" | "role">,
  action: string,
  detail: string
): void {
  matter.audit_log.unshift(makeAuditEntry(actor, action, detail));
  matter.updated_at = nowIso();
}

export function pushChamberAudit(
  data: LawLensStore,
  actor: Pick<Member, "id" | "name" | "role">,
  action: string,
  detail: string
): void {
  data.chamber_audit_log.unshift(makeAuditEntry(actor, action, detail));
}

export function canAccessMatter(matter: Matter, member: Member): boolean {
  if (member.role === "signing_advocate") return true;
  return (
    matter.owner_id === member.id ||
    matter.assigned_to_ids.includes(member.id)
  );
}

export function openMatterCount(data: LawLensStore): number {
  return data.matters.filter((m) => m.status !== "archived").length;
}
