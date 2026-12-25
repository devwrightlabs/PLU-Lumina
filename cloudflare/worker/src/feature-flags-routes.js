// PLU-Lumina Fail-Closed Feature Flags + Wave 1A Tier 0 Gated Routes for Cloudflare Worker (D1).
// Matches /workspace/docs/FEATURE_FLAGS_SPEC.md v1.0.0 verbatim.
// Exact parity with artifacts/api-server/src/lib/featureFlags.ts & routes/features.ts.
import { checkShield } from "../../src/artifacts/api-server/src/lib/intel/horizon.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Admin-Token, X-Support-Admin-Token, X-Voter-Key",
};

const FLAG_KEY_RE = /^[a-z0-9_]{2,64}$/;

function nowIso() {
  return new Date().toISOString();
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...CORS,
    },
  });
}

function constantTimeEqual(a, b) {
  const enc = new TextEncoder();
  const ab = enc.encode(String(a));
  const bb = enc.encode(String(b));
  const len = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < len; i++) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

function extractAdminToken(request) {
  const direct = request.headers.get("x-admin-token");
  if (direct && direct.trim()) return direct.trim();
  const auth = request.headers.get("authorization") || "";
  if (auth.startsWith("Bearer ")) {
    const tok = auth.slice(7).trim();
    if (tok) return tok;
  }
  return "";
}

function verifyAdmin(request, env) {
  const secret = String(env?.FEATURE_ADMIN_TOKEN || env?.SUPPORT_ADMIN_TOKEN || "").trim();
  if (!secret || secret.length < 16) {
    return { ok: false, response: json({ error: "ADMIN_UNAVAILABLE" }, 503) };
  }
  const incoming = extractAdminToken(request);
  if (!incoming || !constantTimeEqual(incoming, secret)) {
    return { ok: false, response: json({ error: "UNAUTHORIZED" }, 401) };
  }
  return { ok: true, actor: "admin" };
}

function isTier2Locked(row, env) {
  const isTier2 = Number(row.compliance_tier) === 2 || row.requires_legal_signoff === 1 || row.requires_legal_signoff === true;
  if (!isTier2) return false;
  const hasRef = Boolean(row.legal_signoff_ref && String(row.legal_signoff_ref).trim());
  const unlocked = env?.ALLOW_TIER2_FLAGS === "true";
  return !(hasRef && unlocked);
}

function normalizeFlagRow(row) {
  return {
    key: String(row.key),
    enabled: row.enabled === 1 || row.enabled === true,
    stage: String(row.stage || "wave1"),
    compliance_tier: Number(row.compliance_tier ?? 0),
    requires_legal_signoff: row.requires_legal_signoff === 1 || row.requires_legal_signoff === true,
    legal_signoff_ref: row.legal_signoff_ref ?? null,
    description: String(row.description || ""),
    updated_by: String(row.updated_by || "system"),
    updated_at: String(row.updated_at || nowIso()),
  };
}

function normalizeAuditRow(row) {
  return {
    id: Number(row.id),
    flag_key: String(row.flag_key),
    previous_enabled: row.previous_enabled === 1 || row.previous_enabled === true,
    new_enabled: row.new_enabled === 1 || row.new_enabled === true,
    actor: String(row.actor || "admin"),
    reason: String(row.reason || ""),
    created_at: String(row.created_at || nowIso()),
  };
}

export async function isFeatureEnabled(env, key) {
  if (!key || typeof key !== "string" || !env?.DB) return false;
  try {
    const row = await env.DB.prepare(
      "SELECT key, enabled, compliance_tier, requires_legal_signoff, legal_signoff_ref FROM feature_flags WHERE key = ?",
    )
      .bind(key)
      .first();
    if (!row) return false;
    const isOn = row.enabled === 1 || row.enabled === true;
    if (!isOn) return false;
    if (isTier2Locked(row, env)) return false;
    return true;
  } catch {
    return false; // Fail-closed on any DB or runtime error
  }
}

export async function requireFeature(env, key) {
  const enabled = await isFeatureEnabled(env, key);
  if (!enabled) {
    return json({ error: "FEATURE_DISABLED", flag: key }, 503);
  }
  return null;
}

export function isFeatureFlagsPath(apiPath) {
  return (
    apiPath === "/features" ||
    apiPath === "/admin/features" ||
    apiPath.startsWith("/admin/features/") ||
    apiPath === "/intel/shield/batch"
  );
}

async function readJsonBody(request) {
  try {
    const text = await request.text();
    if (!text) return null;
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function handleFeatureFlags(request, env, apiPath) {
  const method = request.method;

  // 1. GET /api/features (public, read-only, fail-closed)
  if (method === "GET" && apiPath === "/features") {
    if (!env?.DB) {
      return json({ flags: {}, degraded: true, updatedAt: nowIso() }, 200);
    }
    try {
      const res = await env.DB.prepare(
        "SELECT key, enabled, compliance_tier, requires_legal_signoff, legal_signoff_ref, updated_at FROM feature_flags ORDER BY key ASC",
      ).all();
      const rows = Array.isArray(res?.results) ? res.results : [];
      const flags = {};
      let latest = "";
      for (const row of rows) {
        const isOn = row.enabled === 1 || row.enabled === true;
        flags[String(row.key)] = isOn && !isTier2Locked(row, env);
        if (row.updated_at && String(row.updated_at) > latest) {
          latest = String(row.updated_at);
        }
      }
      return json({ flags, degraded: false, updatedAt: latest || nowIso() }, 200);
    } catch {
      return json({ flags: {}, degraded: true, updatedAt: nowIso() }, 200);
    }
  }

  // 2. GET /api/admin/features (admin-only)
  if (method === "GET" && apiPath === "/admin/features") {
    const auth = verifyAdmin(request, env);
    if (!auth.ok) return auth.response;
    if (!env?.DB) return json({ error: "DB_UNAVAILABLE" }, 503);
    try {
      const flagsRes = await env.DB.prepare(
        "SELECT key, enabled, stage, compliance_tier, requires_legal_signoff, legal_signoff_ref, description, updated_by, updated_at FROM feature_flags ORDER BY compliance_tier ASC, key ASC",
      ).all();
      const auditRes = await env.DB.prepare(
        "SELECT id, flag_key, previous_enabled, new_enabled, actor, reason, created_at FROM feature_flag_audit ORDER BY id DESC LIMIT 25",
      ).all();
      const flags = (Array.isArray(flagsRes?.results) ? flagsRes.results : []).map(normalizeFlagRow);
      const audit = (Array.isArray(auditRes?.results) ? auditRes.results : []).map(normalizeAuditRow);
      return json({ flags, audit, tier1_paused: env?.ALLOW_TIER1_FLAGS !== "true" }, 200);
    } catch {
      return json({ error: "DB_ERROR" }, 503);
    }
  }

  // 3. PATCH /api/admin/features/:key (admin-only)
  if (method === "PATCH" && apiPath.startsWith("/admin/features/")) {
    const auth = verifyAdmin(request, env);
    if (!auth.ok) return auth.response;

    const rawKey = apiPath.slice("/admin/features/".length);
    let key;
    try {
      key = decodeURIComponent(rawKey);
    } catch {
      return json({ error: "INVALID_FLAG_KEY" }, 400);
    }
    if (!FLAG_KEY_RE.test(key)) {
      return json({ error: "INVALID_FLAG_KEY", message: "Flag key must match /^[a-z0-9_]{2,64}$/." }, 400);
    }

    const body = await readJsonBody(request);
    if (!body || typeof body.enabled !== "boolean") {
      return json({ error: "INVALID_BODY", message: "Request body must include boolean 'enabled'." }, 400);
    }
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 240) : "";

    if (!env?.DB) return json({ error: "DB_UNAVAILABLE" }, 503);

    try {
      const existing = await env.DB.prepare(
        "SELECT key, enabled, stage, compliance_tier, requires_legal_signoff, legal_signoff_ref, description, updated_by, updated_at FROM feature_flags WHERE key = ?",
      )
        .bind(key)
        .first();
      if (!existing) {
        return json({ error: "FLAG_NOT_FOUND", flag: key }, 404);
      }

      if (body.enabled === true && Number(existing.compliance_tier) === 1 && env?.ALLOW_TIER1_FLAGS !== "true") {
        return json(
          {
            error: "MONETIZATION_PAUSED",
            flag: key,
            message: "Tier 1 monetization flags are paused while ALLOW_TIER1_FLAGS is not enabled.",
          },
          403,
        );
      }

      if (body.enabled === true && isTier2Locked(existing, env)) {
        return json(
          {
            error: "COMPLIANCE_LOCKED",
            flag: key,
            message: "Tier 2 flag requires legal_signoff_ref and server unlock.",
          },
          403,
        );
      }

      const prevInt = existing.enabled === 1 || existing.enabled === true ? 1 : 0;
      const nextInt = body.enabled ? 1 : 0;
      const ts = nowIso();

      await env.DB.batch([
        env.DB.prepare("UPDATE feature_flags SET enabled = ?, updated_by = ?, updated_at = ? WHERE key = ?").bind(
          nextInt,
          auth.actor,
          ts,
          key,
        ),
        env.DB.prepare(
          "INSERT INTO feature_flag_audit (flag_key, previous_enabled, new_enabled, actor, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        ).bind(key, prevInt, nextInt, auth.actor, reason, ts),
      ]);

      const updated = await env.DB.prepare(
        "SELECT key, enabled, stage, compliance_tier, requires_legal_signoff, legal_signoff_ref, description, updated_by, updated_at FROM feature_flags WHERE key = ?",
      )
        .bind(key)
        .first();
      const latestAudit = await env.DB.prepare(
        "SELECT id, flag_key, previous_enabled, new_enabled, actor, reason, created_at FROM feature_flag_audit WHERE flag_key = ? ORDER BY id DESC LIMIT 1",
      )
        .bind(key)
        .first();

      return json(
        {
          flag: normalizeFlagRow(updated || { ...existing, enabled: nextInt, updated_by: auth.actor, updated_at: ts }),
          audit: latestAudit ? normalizeAuditRow(latestAudit) : null,
        },
        200,
      );
    } catch {
      return json({ error: "DB_ERROR" }, 503);
    }
  }

  // 4. POST /api/intel/shield/batch (Wave 1A Tier 0 gated endpoint — fails closed 503 when shield_batch_scan is OFF)
  if (method === "POST" && apiPath === "/intel/shield/batch") {
    const blocked = await requireFeature(env, "shield_batch_scan");
    if (blocked) return blocked;

    const body = await readJsonBody(request);
    const rawItems = Array.isArray(body?.items) ? body.items : null;
    if (!rawItems || rawItems.length === 0 || rawItems.length > 10) {
      return json({ error: "INVALID_BODY", message: "Provide between 1 and 10 items to scan." }, 400);
    }
    const results = rawItems.map((entry) => {
      const text = typeof entry === "string" ? entry.trim() : "";
      const scan = checkShield({ text });
      return { input: text, ...scan };
    });
    return json({ flag: "shield_batch_scan", count: results.length, results }, 200);
  }

  return json({ error: "NOT_FOUND" }, 404);
}
