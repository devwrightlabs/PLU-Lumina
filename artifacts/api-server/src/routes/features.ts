import { Router, type IRouter, type Request, type Response } from "express";
import { asc, desc, eq } from "drizzle-orm";
import { db, featureFlagsTable, featureFlagAuditTable } from "@workspace/db";
import {
  FLAG_KEY_RE,
  isTier2Locked,
  normalizeAuditRow,
  normalizeFlagRow,
  requireFeature,
  verifyFeatureAdmin,
} from "../lib/featureFlags";
import { checkShield } from "../lib/intel/horizon";

const router: IRouter = Router();

// 1. GET /api/features (public, read-only, fail-closed)
router.get("/features", async (_req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  if (!db) {
    res.status(200).json({ flags: {}, degraded: true, updatedAt: new Date().toISOString() });
    return;
  }
  try {
    const rows = await db
      .select()
      .from(featureFlagsTable)
      .orderBy(asc(featureFlagsTable.key));
    const flags: Record<string, boolean> = {};
    let latest = "";
    for (const row of rows) {
      flags[row.key] = Boolean(row.enabled) && !isTier2Locked(row);
      const iso = row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt);
      if (iso > latest) latest = iso;
    }
    res.status(200).json({
      flags,
      degraded: false,
      updatedAt: latest || new Date().toISOString(),
    });
  } catch {
    res.status(200).json({ flags: {}, degraded: true, updatedAt: new Date().toISOString() });
  }
});

// 2. GET /api/admin/features (admin-only)
router.get("/admin/features", async (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  const auth = verifyFeatureAdmin(req, res);
  if (!auth.ok) return;
  if (!db) {
    res.status(503).json({ error: "DB_UNAVAILABLE" });
    return;
  }
  try {
    const [flagRows, auditRows] = await Promise.all([
      db
        .select()
        .from(featureFlagsTable)
        .orderBy(asc(featureFlagsTable.complianceTier), asc(featureFlagsTable.key)),
      db
        .select()
        .from(featureFlagAuditTable)
        .orderBy(desc(featureFlagAuditTable.id))
        .limit(25),
    ]);
    res.status(200).json({
      flags: flagRows.map(normalizeFlagRow),
      audit: auditRows.map(normalizeAuditRow),
      tier1_paused: process.env.ALLOW_TIER1_FLAGS !== "true",
    });
  } catch {
    res.status(503).json({ error: "DB_ERROR" });
  }
});

// 3. PATCH /api/admin/features/:key (admin-only)
router.patch("/admin/features/:key", async (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  const auth = verifyFeatureAdmin(req, res);
  if (!auth.ok) return;

  let key = String(req.params.key || "");
  try {
    key = decodeURIComponent(key);
  } catch {
    res.status(400).json({ error: "INVALID_FLAG_KEY" });
    return;
  }
  if (!FLAG_KEY_RE.test(key)) {
    res.status(400).json({ error: "INVALID_FLAG_KEY", message: "Flag key must match /^[a-z0-9_]{2,64}$/." });
    return;
  }

  const body = req.body as { enabled?: unknown; reason?: unknown } | undefined;
  if (!body || typeof body.enabled !== "boolean") {
    res.status(400).json({ error: "INVALID_BODY", message: "Request body must include boolean 'enabled'." });
    return;
  }
  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 240) : "";

  if (!db) {
    res.status(503).json({ error: "DB_UNAVAILABLE" });
    return;
  }

  try {
    const existingRows = await db
      .select()
      .from(featureFlagsTable)
      .where(eq(featureFlagsTable.key, key))
      .limit(1);
    const existing = existingRows[0];
    if (!existing) {
      res.status(404).json({ error: "FLAG_NOT_FOUND", flag: key });
      return;
    }

    if (body.enabled === true && Number(existing.complianceTier) === 1 && process.env.ALLOW_TIER1_FLAGS !== "true") {
      res.status(403).json({
        error: "MONETIZATION_PAUSED",
        flag: key,
        message: "Tier 1 monetization flags are paused while ALLOW_TIER1_FLAGS is not enabled.",
      });
      return;
    }

    if (body.enabled === true && isTier2Locked(existing)) {
      res.status(403).json({
        error: "COMPLIANCE_LOCKED",
        flag: key,
        message: "Tier 2 flag requires legal_signoff_ref and server unlock.",
      });
      return;
    }

    const now = new Date();
    const { updated, audit } = await db.transaction(async (tx) => {
      const [u] = await tx
        .update(featureFlagsTable)
        .set({
          enabled: body.enabled as boolean,
          updatedBy: auth.actor,
          updatedAt: now,
        })
        .where(eq(featureFlagsTable.key, key))
        .returning();

      const [a] = await tx
        .insert(featureFlagAuditTable)
        .values({
          flagKey: key,
          previousEnabled: Boolean(existing.enabled),
          newEnabled: body.enabled as boolean,
          actor: auth.actor,
          reason,
          createdAt: now,
        })
        .returning();

      return { updated: u, audit: a };
    });

    res.status(200).json({
      flag: normalizeFlagRow(updated),
      audit: audit ? normalizeAuditRow(audit) : null,
    });
  } catch {
    res.status(503).json({ error: "DB_ERROR" });
  }
});

// 4. POST /api/intel/shield/batch (Wave 1A Tier 0 gated endpoint — fails closed 503 when shield_batch_scan is OFF)
router.post("/intel/shield/batch", requireFeature("shield_batch_scan"), (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  const body = req.body as { items?: unknown } | undefined;
  const rawItems = Array.isArray(body?.items) ? body.items : null;
  if (!rawItems || rawItems.length === 0 || rawItems.length > 10) {
    res.status(400).json({ error: "INVALID_BODY", message: "Provide between 1 and 10 items to scan." });
    return;
  }
  const results = rawItems.map((entry) => {
    const text = typeof entry === "string" ? entry.trim() : "";
    const scan = checkShield({ text });
    return { input: text, ...scan };
  });
  res.status(200).json({ flag: "shield_batch_scan", count: results.length, results });
});

export default router;
