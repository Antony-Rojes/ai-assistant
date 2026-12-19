import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import * as store from "./store.ts";
import type { Member, MemberRole, SafeMember } from "./types.ts";

const SESSION_SECRET =
  process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

export interface AuthContext {
  member: Member;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return { hash, salt };
}

export function verifyPassword(password: string, salt: string, storedHash: string): boolean {
  const computed = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(storedHash, "hex");
  if (computed.length !== expected.length) return false;
  return crypto.timingSafeEqual(computed, expected);
}

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function createInviteToken(): { token: string; tokenHash: string; expiresAt: string } {
  const token = crypto.randomBytes(24).toString("base64url");
  const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 7).toISOString();
  return { token, tokenHash: hashToken(token), expiresAt };
}

export function createSessionToken(member: Member): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: member.id,
      role: member.role,
      exp: Date.now() + SESSION_TTL_MS,
    })
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", SESSION_SECRET)
    .update(payload)
    .digest("base64url");
  return `${payload}.${sig}`;
}

export function verifySessionToken(token: string): { sub: string; role: MemberRole } | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac("sha256", SESSION_SECRET)
    .update(payload)
    .digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf-8")) as {
      sub?: string;
      role?: MemberRole;
      exp?: number;
    };
    if (!parsed.sub || !parsed.role || !parsed.exp || parsed.exp < Date.now()) {
      return null;
    }
    return { sub: parsed.sub, role: parsed.role };
  } catch {
    return null;
  }
}

export function toSafeMember(m: Member): SafeMember {
  return {
    id: m.id,
    name: m.name,
    email: m.email,
    role: m.role,
    status: m.status,
    invited_by: m.invited_by,
    created_at: m.created_at,
  };
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) {
    res.status(401).json({ error: "Sign in required." });
    return;
  }
  const verified = verifySessionToken(token);
  if (!verified) {
    res.status(401).json({ error: "Invalid or expired session. Please sign in again." });
    return;
  }
  const data = store.loadStore();
  const member = data.members.find((m) => m.id === verified.sub && m.status === "active");
  if (!member) {
    res.status(401).json({ error: "Account not found or inactive." });
    return;
  }
  req.auth = { member };
  next();
}

export function requireSigningAdvocate(req: Request, res: Response, next: NextFunction): void {
  if (!req.auth || req.auth.member.role !== "signing_advocate") {
    res.status(403).json({ error: "Only the signing advocate can perform this action." });
    return;
  }
  next();
}
