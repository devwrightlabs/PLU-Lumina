import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { eq } from "drizzle-orm";
import { db, featureFlagsTable, type FeatureFlagRow, type FeatureFlagAuditRow } from "@workspace/db";

export const FLAG_KEY_RE = /^[a-z0-9_]{2,64}$/;

export function constantTimeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  const len = Math.max(ab.length, bb.length);
  if (len === 0) return true;
  const ap = Buffer.alloc(len);
  const bp = Buffer.alloc(len);
  ab.copy(ap);
  bb.copy(bp);
  const sameBytes = crypto.timingSafeEqual(ap, bp);
  return sameBytes && ab.length === bb.length;
}

export function extractAdminToken(req: Request): string {
  const direct = req.header("x-admin-token");
  if (direct && direct.trim()) return direct.trim();
  const auth = req.header("authorization") || "";
  if (auth.startsWith("Bearer ")) {
    const tok = auth.slice(7).trim();
    if (tok) return tok;
  }
  return "";
}

export function verifyFeatureAdmin(req: Request, res: Response): { ok: true; actor: string } | { ok: false } {
  const secret = String(process.env.FEATURE_ADMIN_TOKEN || process.env.SUPPORT_ADMIN_TOKEN || "").trim();
  if (!secret || secret.length < 16) {
    res.setHeader("Cache-Control", "no-store");
    res.status(503).json({ error: "ADMIN_UNAVAILABLE" });
    return { ok: false };
  }
  const incoming = extractAdminToken(req);
  if (!incoming || !constantTimeEqual(incoming, secret)) {
    res.setHeader("Cache-Control", "no-store");
    res.status(401).json({ error: "UNAUTHORIZED" });
    return { ok: false };
  }
  return { ok: true, actor: "admin" };
}

export function isTier2Locked(row: {
  complianceTier?: number | null;
  requiresLegalSignoff?: boolean | null;
  legalSignoffRef?: string | null;
}): boolean {
  const isTier2 = Number(row.complianceTier ?? 0) === 2 || Boolean(row.requiresLegalSignoff);
  if (!isTier2) return false;
  const hasRef = Boolean(row.legalSignoffRef && String(row.legalSignoffRef).trim());
  const unlocked = process.env.ALLOW_TIER2_FLAGS === "true";
  return !(hasRef && unlocked);
}

export function normalizeFlagRow(row: FeatureFlagRow) {
  return {
    key: row.key,
    enabled: Boolean(row.enabled),
    stage: row.stage,
    compliance_tier: Number(row.complianceTier),
    requires_legal_signoff: Boolean(row.requiresLegalSignoff),
    legal_signoff_ref: row.legalSignoffRef ?? null,
    description: row.description,
    updated_by: row.updatedBy,
    updated_at: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt),
  };
}

export function normalizeAuditRow(row: FeatureFlagAuditRow) {
  return {
    id: Number(row.id),
    flag_key: row.flagKey,
    previous_enabled: Boolean(row.previousEnabled),
    new_enabled: Boolean(row.newEnabled),
    actor: row.actor,
    reason: row.reason,
    created_at: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
  };
}

export async function isFeatureEnabled(key: string): Promise<boolean> {
  if (!key || typeof key !== "string" || !db) return false;
  try {
    const rows = await db
      .select()
      .from(featureFlagsTable)
      .where(eq(featureFlagsTable.key, key))
      .limit(1);
    const row = rows[0];
    if (!row || !row.enabled) return false;
    if (isTier2Locked(row)) return false;
    return true;
  } catch {
    return false; // Fail-closed on any DB or runtime error
  }
}

export function requireFeature(key: string) {
  return async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    const enabled = await isFeatureEnabled(key);
    if (!enabled) {
      res.setHeader("Cache-Control", "no-store");
      res.status(503).json({ error: "FEATURE_DISABLED", flag: key });
      return;
    }
    next();
  };
}
