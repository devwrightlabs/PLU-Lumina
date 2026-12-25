import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import worker, { isFeatureEnabled, requireFeature } from "../dist/index.js";

const ADMIN_TOKEN = "lumina-wave1a-admin-token-32-chars-min";
const MIGRATION_PATH = path.resolve(
  path.dirname(new URL(import.meta.url).pathname),
  "../../migrations/0004_feature_flags_d1.sql",
);
const MIGRATION_SQL = fs.readFileSync(MIGRATION_PATH, "utf8");

function createD1Adapter(sqlText) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  if (sqlText) sqlite.exec(sqlText);
  return {
    sqlite,
    prepare(query) {
      return {
        _params: [],
        bind(...params) {
          this._params = params;
          return this;
        },
        async first() {
          const stmt = sqlite.prepare(query);
          const row = stmt.get(...this._params);
          return row === undefined ? null : row;
        },
        async all() {
          const stmt = sqlite.prepare(query);
          return { results: stmt.all(...this._params) };
        },
        async run() {
          const stmt = sqlite.prepare(query);
          const info = stmt.run(...this._params);
          return { success: true, meta: { changes: info.changes, last_row_id: info.lastInsertRowid } };
        },
      };
    },
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const out = [];
        for (const s of statements) {
          out.push(await s.run());
        }
        sqlite.exec("COMMIT");
        return out;
      } catch (err) {
        sqlite.exec("ROLLBACK");
        throw err;
      }
    },
  };
}

function makeEnv(overrides = {}) {
  const DB = createD1Adapter(MIGRATION_SQL);
  return {
    DB,
    FEATURE_ADMIN_TOKEN: ADMIN_TOKEN,
    ...overrides,
  };
}

function req(pathname, init = {}) {
  return new Request("https://plu-lumina.devwrightlabs.workers.dev" + pathname, init);
}

test("1. Seeded Wave 1 flags default OFF, Tier 1 paused, zero Tier 2 DARE Act flags", async () => {
  const env = makeEnv();
  const res = await worker.fetch(req("/api/features"), env);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const body = await res.json();
  assert.equal(body.degraded, false);
  assert.deepEqual(body.flags, {
    pro_alerts: false,
    shield_batch_scan: false,
    watchlist_alerts: false,
  });

  const adminRes = await worker.fetch(
    req("/api/admin/features", { headers: { "X-Admin-Token": ADMIN_TOKEN } }),
    env,
  );
  assert.equal(adminRes.status, 200);
  const adminBody = await adminRes.json();
  assert.equal(adminBody.flags.length, 3);
  assert.equal(adminBody.flags.filter((f) => f.compliance_tier === 2).length, 0);
  assert.equal(adminBody.flags.every((f) => f.enabled === false), true);
  assert.equal(adminBody.flags.find((f) => f.key === "pro_alerts").compliance_tier, 1);
});

test("2. Missing and disabled flags fail closed (isFeatureEnabled=false, gated route 503 FEATURE_DISABLED)", async () => {
  const env = makeEnv();
  assert.equal(await isFeatureEnabled(env, "nonexistent_flag"), false);
  assert.equal(await isFeatureEnabled(env, "shield_batch_scan"), false);

  const blocked = await requireFeature(env, "nonexistent_flag");
  assert.equal(blocked.status, 503);
  assert.deepEqual(await blocked.json(), { error: "FEATURE_DISABLED", flag: "nonexistent_flag" });

  const batchRes = await worker.fetch(
    req("/api/intel/shield/batch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: ["example.com"] }),
    }),
    env,
  );
  assert.equal(batchRes.status, 503);
  assert.equal(batchRes.headers.get("cache-control"), "no-store");
  assert.deepEqual(await batchRes.json(), { error: "FEATURE_DISABLED", flag: "shield_batch_scan" });
});

test("3. DB failure and missing DB binding fail closed", async () => {
  const missingDbEnv = { FEATURE_ADMIN_TOKEN: ADMIN_TOKEN };
  assert.equal(await isFeatureEnabled(missingDbEnv, "shield_batch_scan"), false);

  const pubMissing = await worker.fetch(req("/api/features"), missingDbEnv);
  assert.equal(pubMissing.status, 200);
  const pubMissingJson = await pubMissing.json();
  assert.deepEqual(pubMissingJson.flags, {});
  assert.equal(pubMissingJson.degraded, true);

  const throwingEnv = {
    DB: {
      prepare() {
        throw new Error("D1 offline");
      },
    },
    FEATURE_ADMIN_TOKEN: ADMIN_TOKEN,
  };
  assert.equal(await isFeatureEnabled(throwingEnv, "shield_batch_scan"), false);
  const pubThrow = await worker.fetch(req("/api/features"), throwingEnv);
  assert.equal(pubThrow.status, 200);
  assert.equal((await pubThrow.json()).degraded, true);

  const gatedThrow = await worker.fetch(
    req("/api/intel/shield/batch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: ["example.com"] }),
    }),
    throwingEnv,
  );
  assert.equal(gatedThrow.status, 503);
  assert.deepEqual(await gatedThrow.json(), { error: "FEATURE_DISABLED", flag: "shield_batch_scan" });
});

test("4. Admin auth fails closed: 503 when unset/short, 401 when missing/wrong, 200 when valid", async () => {
  const envNoSecret = makeEnv({ FEATURE_ADMIN_TOKEN: "", SUPPORT_ADMIN_TOKEN: "" });
  const r503 = await worker.fetch(req("/api/admin/features"), envNoSecret);
  assert.equal(r503.status, 503);
  assert.deepEqual(await r503.json(), { error: "ADMIN_UNAVAILABLE" });

  const envShortSecret = makeEnv({ FEATURE_ADMIN_TOKEN: "too-short" });
  const r503Short = await worker.fetch(req("/api/admin/features"), envShortSecret);
  assert.equal(r503Short.status, 503);

  const env = makeEnv();
  const r401Missing = await worker.fetch(req("/api/admin/features"), env);
  assert.equal(r401Missing.status, 401);

  const r401Wrong = await worker.fetch(
    req("/api/admin/features", { headers: { "X-Admin-Token": "wrong-token-value-1234567890" } }),
    env,
  );
  assert.equal(r401Wrong.status, 401);

  // Bearer header also accepted
  const r200Bearer = await worker.fetch(
    req("/api/admin/features", { headers: { Authorization: "Bearer " + ADMIN_TOKEN } }),
    env,
  );
  assert.equal(r200Bearer.status, 200);

  // SUPPORT_ADMIN_TOKEN fallback
  const envFallback = makeEnv({ FEATURE_ADMIN_TOKEN: undefined, SUPPORT_ADMIN_TOKEN: ADMIN_TOKEN });
  const r200Fallback = await worker.fetch(
    req("/api/admin/features", { headers: { "X-Admin-Token": ADMIN_TOKEN } }),
    envFallback,
  );
  assert.equal(r200Fallback.status, 200);
});

test("5. Input validation and unknown flag rejection (400 / 404, never auto-creates)", async () => {
  const env = makeEnv();
  const badKey = await worker.fetch(
    req("/api/admin/features/BAD-KEY!", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "X-Admin-Token": ADMIN_TOKEN },
      body: JSON.stringify({ enabled: true }),
    }),
    env,
  );
  assert.equal(badKey.status, 400);

  const badBody = await worker.fetch(
    req("/api/admin/features/shield_batch_scan", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "X-Admin-Token": ADMIN_TOKEN },
      body: JSON.stringify({ enabled: "yes" }),
    }),
    env,
  );
  assert.equal(badBody.status, 400);

  const unknownKey = await worker.fetch(
    req("/api/admin/features/never_seeded_flag", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "X-Admin-Token": ADMIN_TOKEN },
      body: JSON.stringify({ enabled: true }),
    }),
    env,
  );
  assert.equal(unknownKey.status, 404);
});

test("6. Tier 0 toggle ON/OFF persists, unlocks gated route, and writes audit trail", async () => {
  const env = makeEnv();
  const patchOn = await worker.fetch(
    req("/api/admin/features/shield_batch_scan", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "X-Admin-Token": ADMIN_TOKEN },
      body: JSON.stringify({ enabled: true, reason: "Ship gate verification" }),
    }),
    env,
  );
  assert.equal(patchOn.status, 200);
  const onBody = await patchOn.json();
  assert.equal(onBody.flag.enabled, true);
  assert.equal(onBody.audit.flag_key, "shield_batch_scan");
  assert.equal(onBody.audit.previous_enabled, false);
  assert.equal(onBody.audit.new_enabled, true);
  assert.equal(onBody.audit.reason, "Ship gate verification");

  const pub = await (await worker.fetch(req("/api/features"), env)).json();
  assert.equal(pub.flags.shield_batch_scan, true);

  const batchOk = await worker.fetch(
    req("/api/intel/shield/batch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: ["example.com", "minepi-claim.xyz"] }),
    }),
    env,
  );
  assert.equal(batchOk.status, 200);
  const batchJson = await batchOk.json();
  assert.equal(batchJson.count, 2);

  // Toggle back OFF
  const patchOff = await worker.fetch(
    req("/api/admin/features/shield_batch_scan", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "X-Admin-Token": ADMIN_TOKEN },
      body: JSON.stringify({ enabled: false, reason: "Revert to default OFF" }),
    }),
    env,
  );
  assert.equal(patchOff.status, 200);
  const offBody = await patchOff.json();
  assert.equal(offBody.flag.enabled, false);
  assert.equal(offBody.audit.previous_enabled, true);
  assert.equal(offBody.audit.new_enabled, false);

  const batchBlocked = await worker.fetch(
    req("/api/intel/shield/batch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: ["example.com"] }),
    }),
    env,
  );
  assert.equal(batchBlocked.status, 503);
});

test("7. Tier 2 hard compliance lock on PATCH and defense-in-depth at runtime", async () => {
  const env = makeEnv();
  // Insert a synthetic Tier 2 test flag (never seeded in migration!)
  env.DB.sqlite.exec(`
    INSERT INTO feature_flags (key, enabled, stage, compliance_tier, requires_legal_signoff, legal_signoff_ref, description, updated_by)
    VALUES ('synthetic_tier2_test', 0, 'draft', 2, 1, NULL, 'Synthetic Tier 2 lock test', 'test');
  `);

  // Attempt without legal_signoff_ref or ALLOW_TIER2_FLAGS -> 403 COMPLIANCE_LOCKED
  const locked1 = await worker.fetch(
    req("/api/admin/features/synthetic_tier2_test", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "X-Admin-Token": ADMIN_TOKEN },
      body: JSON.stringify({ enabled: true }),
    }),
    env,
  );
  assert.equal(locked1.status, 403);
  assert.equal((await locked1.json()).error, "COMPLIANCE_LOCKED");

  // Add legal_signoff_ref, still without ALLOW_TIER2_FLAGS -> 403 COMPLIANCE_LOCKED
  env.DB.sqlite.exec("UPDATE feature_flags SET legal_signoff_ref = 'LEGAL-SIGN-001' WHERE key = 'synthetic_tier2_test';");
  const locked2 = await worker.fetch(
    req("/api/admin/features/synthetic_tier2_test", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "X-Admin-Token": ADMIN_TOKEN },
      body: JSON.stringify({ enabled: true }),
    }),
    env,
  );
  assert.equal(locked2.status, 403);

  // Defense-in-depth: force enabled=1 directly in DB without ALLOW_TIER2_FLAGS -> still false!
  env.DB.sqlite.exec("UPDATE feature_flags SET enabled = 1 WHERE key = 'synthetic_tier2_test';");
  assert.equal(await isFeatureEnabled(env, "synthetic_tier2_test"), false);
  const pubForced = await (await worker.fetch(req("/api/features"), env)).json();
  assert.equal(pubForced.flags.synthetic_tier2_test, false);

  // With both legal_signoff_ref AND ALLOW_TIER2_FLAGS='true', runtime evaluates true
  const unlockedEnv = { ...env, ALLOW_TIER2_FLAGS: "true" };
  assert.equal(await isFeatureEnabled(unlockedEnv, "synthetic_tier2_test"), true);
});

test("8. Tier 1 enable is 403 MONETIZATION_PAUSED while ALLOW_TIER1_FLAGS is unset, and admin list reports tier1_paused", async () => {
  const env = makeEnv();
  const list = await worker.fetch(req("/api/admin/features", { headers: { "X-Admin-Token": ADMIN_TOKEN } }), env);
  assert.equal(list.status, 200);
  assert.equal((await list.json()).tier1_paused, true);

  const blocked = await worker.fetch(
    req("/api/admin/features/pro_alerts", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "X-Admin-Token": ADMIN_TOKEN },
      body: JSON.stringify({ enabled: true }),
    }),
    env,
  );
  assert.equal(blocked.status, 403);
  const body = await blocked.json();
  assert.equal(body.error, "MONETIZATION_PAUSED");
  assert.equal(body.flag, "pro_alerts");

  const off = await worker.fetch(
    req("/api/admin/features/pro_alerts", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "X-Admin-Token": ADMIN_TOKEN },
      body: JSON.stringify({ enabled: false }),
    }),
    env,
  );
  assert.equal(off.status, 200);
});

test("9. Malformed percent-encoding on flag key returns 400 INVALID_FLAG_KEY", async () => {
  const env = makeEnv();
  const res = await worker.fetch(
    req("/api/admin/features/%E0%A4%A", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "X-Admin-Token": ADMIN_TOKEN },
      body: JSON.stringify({ enabled: false }),
    }),
    env,
  );
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, "INVALID_FLAG_KEY");
});
