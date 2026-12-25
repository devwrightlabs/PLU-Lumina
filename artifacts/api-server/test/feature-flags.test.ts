import assert from "node:assert/strict";
import http from "node:http";
import { sql } from "drizzle-orm";
import { initDb, db } from "@workspace/db";
import app from "../src/app";
import { isFeatureEnabled } from "../src/lib/featureFlags";

const ADMIN_TOKEN = "lumina-express-admin-token-32-chars-min";
let passed = 0;
let failed = 0;

async function check(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ✗ FAIL  ${name}:`, err instanceof Error ? err.message : err);
  }
}

async function run() {
  process.env.NODE_ENV = "test";
  process.env.FEATURE_ADMIN_TOKEN = ADMIN_TOKEN;
  delete process.env.ALLOW_TIER2_FLAGS;
  await initDb();

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("No port");
  const base = `http://127.0.0.1:${addr.port}`;

  async function req(path: string, init?: RequestInit) {
    const res = await fetch(`${base}${path}`, init);
    const json = await res.json().catch(() => null);
    return { status: res.status, headers: res.headers, json };
  }

  try {
    await check("GET /api/features returns Wave 1 seeded flags all OFF, zero Tier 2", async () => {
      const r = await req("/api/features");
      assert.equal(r.status, 200);
      assert.equal(r.headers.get("cache-control"), "no-store");
      assert.equal(r.json.degraded, false);
      assert.deepEqual(r.json.flags, {
        pro_alerts: false,
        shield_batch_scan: false,
        watchlist_alerts: false,
      });

      const a = await req("/api/admin/features", { headers: { "X-Admin-Token": ADMIN_TOKEN } });
      assert.equal(a.status, 200);
      assert.equal(a.json.flags.length, 3);
      assert.equal(a.json.flags.filter((f: { compliance_tier: number }) => f.compliance_tier === 2).length, 0);
      assert.equal(a.json.flags.every((f: { enabled: boolean }) => f.enabled === false), true);
    });

    await check("Missing & disabled flags fail closed (isFeatureEnabled=false, gated 503 FEATURE_DISABLED)", async () => {
      assert.equal(await isFeatureEnabled("nonexistent_flag"), false);
      assert.equal(await isFeatureEnabled("shield_batch_scan"), false);
      const r = await req("/api/intel/shield/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: ["example.com"] }),
      });
      assert.equal(r.status, 503);
      assert.deepEqual(r.json, { error: "FEATURE_DISABLED", flag: "shield_batch_scan" });
    });

    await check("Admin auth fails closed: 503 when unset, 401 when missing/wrong", async () => {
      const prev = process.env.FEATURE_ADMIN_TOKEN;
      delete process.env.FEATURE_ADMIN_TOKEN;
      delete process.env.SUPPORT_ADMIN_TOKEN;
      try {
        const r503 = await req("/api/admin/features");
        assert.equal(r503.status, 503);
        assert.equal(r503.json.error, "ADMIN_UNAVAILABLE");
      } finally {
        process.env.FEATURE_ADMIN_TOKEN = prev;
      }

      const r401a = await req("/api/admin/features");
      assert.equal(r401a.status, 401);
      const r401b = await req("/api/admin/features", {
        headers: { "X-Admin-Token": "wrong-admin-token-1234567890" },
      });
      assert.equal(r401b.status, 401);
    });

    await check("Validation rejects invalid keys (400), non-boolean enabled (400), unknown keys (404)", async () => {
      const badKey = await req("/api/admin/features/BAD-KEY!", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "X-Admin-Token": ADMIN_TOKEN },
        body: JSON.stringify({ enabled: true }),
      });
      assert.equal(badKey.status, 400);

      const badBody = await req("/api/admin/features/shield_batch_scan", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "X-Admin-Token": ADMIN_TOKEN },
        body: JSON.stringify({ enabled: 1 }),
      });
      assert.equal(badBody.status, 400);

      const unknown = await req("/api/admin/features/never_seeded", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "X-Admin-Token": ADMIN_TOKEN },
        body: JSON.stringify({ enabled: true }),
      });
      assert.equal(unknown.status, 404);
    });

    await check("Tier 0 toggle ON/OFF persists, unlocks gated route, and writes audit log", async () => {
      const onRes = await req("/api/admin/features/shield_batch_scan", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "X-Admin-Token": ADMIN_TOKEN },
        body: JSON.stringify({ enabled: true, reason: "Express test flip" }),
      });
      assert.equal(onRes.status, 200);
      assert.equal(onRes.json.flag.enabled, true);
      assert.equal(onRes.json.audit.previous_enabled, false);
      assert.equal(onRes.json.audit.new_enabled, true);
      assert.equal(onRes.json.audit.reason, "Express test flip");

      const batchOk = await req("/api/intel/shield/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: ["example.com", "minepi-claim.xyz"] }),
      });
      assert.equal(batchOk.status, 200);
      assert.equal(batchOk.json.count, 2);

      const offRes = await req("/api/admin/features/shield_batch_scan", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "X-Admin-Token": ADMIN_TOKEN },
        body: JSON.stringify({ enabled: false, reason: "Restore OFF" }),
      });
      assert.equal(offRes.status, 200);
      assert.equal(offRes.json.flag.enabled, false);
      assert.equal(offRes.json.audit.previous_enabled, true);
      assert.equal(offRes.json.audit.new_enabled, false);
    });

    await check("Tier 2 hard lock on PATCH and runtime defense-in-depth", async () => {
      await db.execute(sql.raw(`
        INSERT INTO "feature_flags" ("key", "enabled", "stage", "compliance_tier", "requires_legal_signoff", "legal_signoff_ref", "description", "updated_by")
        VALUES ('synthetic_tier2_test', false, 'draft', 2, true, NULL, 'Synthetic Tier 2 lock test', 'test')
        ON CONFLICT ("key") DO NOTHING;
      `));

      const r1 = await req("/api/admin/features/synthetic_tier2_test", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "X-Admin-Token": ADMIN_TOKEN },
        body: JSON.stringify({ enabled: true }),
      });
      assert.equal(r1.status, 403);
      assert.equal(r1.json.error, "COMPLIANCE_LOCKED");

      await db.execute(sql.raw("UPDATE \"feature_flags\" SET \"legal_signoff_ref\" = 'LEGAL-001', \"enabled\" = true WHERE \"key\" = 'synthetic_tier2_test';"));
      assert.equal(await isFeatureEnabled("synthetic_tier2_test"), false);
      const pub = await req("/api/features");
      assert.equal(pub.json.flags.synthetic_tier2_test, false);

      process.env.ALLOW_TIER2_FLAGS = "true";
      try {
        assert.equal(await isFeatureEnabled("synthetic_tier2_test"), true);
      } finally {
        delete process.env.ALLOW_TIER2_FLAGS;
      }
    });

    await check("Tier 1 enable returns 403 MONETIZATION_PAUSED and admin list reports tier1_paused", async () => {
      const list = await req("/api/admin/features", { headers: { "X-Admin-Token": ADMIN_TOKEN } });
      assert.equal(list.status, 200);
      assert.equal(list.json.tier1_paused, true);
      const blocked = await req("/api/admin/features/pro_alerts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "X-Admin-Token": ADMIN_TOKEN },
        body: JSON.stringify({ enabled: true }),
      });
      assert.equal(blocked.status, 403);
      assert.equal(blocked.json.error, "MONETIZATION_PAUSED");
      const off = await req("/api/admin/features/pro_alerts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "X-Admin-Token": ADMIN_TOKEN },
        body: JSON.stringify({ enabled: false }),
      });
      assert.equal(off.status, 200);
    });

    await check("Malformed percent-encoding on flag key returns 400 INVALID_FLAG_KEY", async () => {
      const bad = await req("/api/admin/features/%E0%A4%A", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "X-Admin-Token": ADMIN_TOKEN },
        body: JSON.stringify({ enabled: false }),
      });
      assert.equal(bad.status, 400);
      assert.equal(bad.json.error, "INVALID_FLAG_KEY");
    });

  } finally {
    server.close();
  }

  console.log(`Feature Flags Summary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

void run();
