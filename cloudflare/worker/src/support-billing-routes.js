import { buildQuotedPlans, createPegPayRateLock, fetchPegPayQuote, formatPi2, quoteUsdInPi } from "./pegpay.js";

// PLU-Lumina Support & Feedback Hub + Non-Custodial Billing routes for Cloudflare Worker (D1).
// Exact parity with artifacts/api-server/src/routes/support.ts & billing.ts (all 12 routes).

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Support-Admin-Token, X-Voter-Key",
};

const SUPPORT_EMAIL = "devwrightlabs@gmail.com";
const VALID_KINDS = new Set(["bug", "feature", "ticket"]);
const VALID_STATUSES = new Set(["open", "planned", "in_progress", "resolved", "closed"]);

export const LUMINA_PLANS = [
  {
    id: "free",
    name: "Core Companion",
    usdCents: 0,
    priceUsd: 0,
    cadence: "free",
    tagline: "Essential read-only Pi intelligence & Testnet Contract Studio.",
    features: [
      "Lumina Shield link, message & address checks",
      "Contract Studio Testnet token & Soroban drafts",
      "Lockup Watchtower & public receipt CSV export",
      "100% non-custodial — never asks for your passphrase",
    ],
    refundPolicy: "Free forever — no charge.",
  },
  {
    id: "pro_monthly",
    name: "Lumina Pro",
    usdCents: 5000,
    priceUsd: 50,
    cadence: "monthly",
    tagline: "Unlimited deep Shield scans, priority Studio exports, and Watchtower alerts.",
    features: [
      "Unlimited batch Shield scans & risk breakdowns",
      "Priority Contract Studio ZIP & PDF audit packs",
      "Multi-wallet Watchtower threshold alerts",
      "Priority private ticket triage via Support Hub",
    ],
    refundPolicy: "7-day full refund on your first plan charge. Non-custodial software license only.",
  },
  {
    id: "studio_pack",
    name: "Contract Studio Pack",
    usdCents: 10000,
    priceUsd: 100,
    cadence: "one_time",
    tagline: "One-time add-on with extended Soroban/Pi pre-launch checklists & templates.",
    features: [
      "Pre-launch stellar.toml & issuer lock checklists",
      "Extended Soroban & utility contract templates",
      "Branded PDF verification sheets for your team",
      "Zero custody — you run every file on your own device",
    ],
    refundPolicy: "7-day refund before pack export download. Non-custodial software add-on.",
  },
];

const PAID_PLAN_MAP = new Map(LUMINA_PLANS.filter((p) => p.id !== "free").map((p) => [p.id, p]));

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
  const bufA = enc.encode(String(a));
  const bufB = enc.encode(String(b));
  const len = Math.max(bufA.length, bufB.length);
  let diff = bufA.length ^ bufB.length;
  for (let i = 0; i < len; i++) {
    diff |= (bufA[i] ?? 0) ^ (bufB[i] ?? 0);
  }
  return diff === 0;
}

async function readJsonBody(request) {
  if (request.method === "GET" || request.method === "HEAD") return {};
  try {
    const parsed = await request.json();
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

async function optionalAuth(request, env, verifyJwt) {
  const auth = request.headers.get("authorization") || "";
  if (!auth.startsWith("Bearer ")) return null;
  const secret = env.LUMINA_JWT_SECRET;
  if (!secret) return null;
  try {
    const payload = await verifyJwt(auth.slice(7).trim(), secret);
    if (payload && typeof payload.uid === "string" && payload.uid.length > 0) {
      return { uid: payload.uid, username: typeof payload.username === "string" ? payload.username : payload.uid };
    }
    return null;
  } catch {
    return null;
  }
}

function checkSupportAdmin(request, env) {
  const configured = typeof env.SUPPORT_ADMIN_TOKEN === "string" ? env.SUPPORT_ADMIN_TOKEN.trim() : "";
  if (!configured) {
    return json(
      {
        error: "Support admin triage is not configured on this environment.",
        code: "SUPPORT_ADMIN_NOT_CONFIGURED",
      },
      503,
    );
  }
  const headerToken = (request.headers.get("x-support-admin-token") || "").trim();
  const authHeader = request.headers.get("authorization") || "";
  const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const supplied = headerToken || bearerToken;
  if (!supplied || !constantTimeEqual(supplied, configured)) {
    return json({ error: "Invalid or missing support admin token.", code: "FORBIDDEN" }, 403);
  }
  return null;
}

async function resolveVoterKey(request, url, body, user) {
  if (user?.uid) return `pi:${user.uid}`;
  const bodyKey = typeof body?.voterKey === "string" ? body.voterKey.trim() : "";
  const queryKey = (url.searchParams.get("voterKey") || "").trim();
  const headerKey = (request.headers.get("x-voter-key") || "").trim();
  const candidate = (bodyKey || queryKey || headerKey).slice(0, 120);
  if (candidate) return `guest:${candidate}`;
  const ip = request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for") || "anonymous";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ip));
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 24);
  return `ip:${hex}`;
}

function serializePublicItem(row, votedSet) {
  return {
    id: row.id,
    kind: row.kind,
    visibility: row.visibility,
    title: row.title,
    body: row.body,
    status: row.status,
    author: row.owner_username || "Pioneer",
    upvotes: Number(row.upvotes ?? 0),
    voted: votedSet ? votedSet.has(row.id) : false,
    triageNote: row.triage_note ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function serializePrivateTicket(row) {
  return {
    id: row.id,
    kind: row.kind,
    visibility: row.visibility,
    title: row.title,
    body: row.body,
    status: row.status,
    ownerPiUid: row.owner_pi_uid,
    ownerUsername: row.owner_username,
    triageNote: row.triage_note ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function getBillingRailState(env) {
  const piApiKey = typeof env.PI_API_KEY === "string" ? env.PI_API_KEY.trim() : "";
  const simulatedAllowed = env.ALLOW_SIMULATED_BILLING === "true";
  return {
    piApiKey,
    simulatedAllowed,
    liveReady: piApiKey.length > 0,
  };
}

const initializedDbs = new WeakSet();
async function ensureSupportBillingSchema(db) {
  if (!db || initializedDbs.has(db)) return;
  const stmts = [
    `CREATE TABLE IF NOT EXISTS support_items (
      id TEXT PRIMARY KEY NOT NULL,
      kind TEXT NOT NULL,
      visibility TEXT NOT NULL DEFAULT 'public',
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      owner_pi_uid TEXT,
      owner_username TEXT,
      upvotes INTEGER NOT NULL DEFAULT 0,
      triage_note TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE INDEX IF NOT EXISTS idx_support_items_visibility ON support_items (visibility, upvotes DESC, created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_support_items_owner ON support_items (owner_pi_uid, created_at DESC)`,
    `CREATE TABLE IF NOT EXISTS support_votes (
      item_id TEXT NOT NULL REFERENCES support_items(id) ON DELETE CASCADE,
      voter_key TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (item_id, voter_key)
    )`,
    `CREATE TABLE IF NOT EXISTS billing_payments (
      id TEXT PRIMARY KEY NOT NULL,
      payment_id TEXT NOT NULL UNIQUE,
      txid TEXT NOT NULL UNIQUE,
      pi_uid TEXT NOT NULL,
      username TEXT NOT NULL,
      plan_id TEXT NOT NULL,
      amount_pi TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'completed',
      rail TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS billing_entitlements (
      pi_uid TEXT PRIMARY KEY NOT NULL,
      username TEXT NOT NULL,
      plan_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      last_payment_id TEXT NOT NULL UNIQUE,
      expires_at TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
  ];
  await db.batch(stmts.map((s) => db.prepare(s)));
  initializedDbs.add(db);
}

export function isSupportOrBillingPath(apiPath) {
  return (
    apiPath === "/support" ||
    apiPath.startsWith("/support/") ||
    apiPath === "/billing" ||
    apiPath.startsWith("/billing/") ||
    apiPath === "/v1/billing" ||
    apiPath.startsWith("/v1/billing/")
  );
}

async function handleBillingVerifyOrComplete(request, env, user, isCompleteEndpoint) {
  if (!user) {
    return json({ error: "Sign in with Pi to manage your Lumina Pro plan.", code: "UNAUTHORIZED" }, 401);
  }

  const rail = getBillingRailState(env);
  if (!rail.liveReady && !rail.simulatedAllowed) {
    return json(
      {
        error: "Live Pi payment rail is not configured yet.",
        code: "BILLING_RAIL_UNAVAILABLE",
      },
      503,
    );
  }

  const payload = await readJsonBody(request);
  const paymentId = typeof payload.paymentId === "string" ? payload.paymentId.trim() : "";
  const txid = typeof payload.txid === "string" ? payload.txid.trim() : "";
  const planId = typeof payload.planId === "string" ? payload.planId.trim() : "";

  if (!paymentId || paymentId.length > 128) {
    return json({ error: "paymentId is required", code: "VALIDATION_ERROR" }, 400);
  }
  if (!txid || txid.length > 128) {
    return json({ error: "txid is required", code: "VALIDATION_ERROR" }, 400);
  }

  const plan = PAID_PLAN_MAP.get(planId);
  if (!plan) {
    return json({ error: "Unknown paid planId", code: "INVALID_PLAN" }, 400);
  }

  // Strict replay protection: reject duplicate paymentId OR duplicate txid before external call.
  const existing = await env.DB.prepare(
    "SELECT id FROM billing_payments WHERE payment_id = ? OR txid = ? LIMIT 1",
  )
    .bind(paymentId, txid)
    .first();

  if (existing) {
    return json(
      {
        error: "This payment or transaction has already been processed.",
        code: "PAYMENT_ALREADY_PROCESSED",
      },
      409,
    );
  }

  const quote = await fetchPegPayQuote(env);
  const quoted = quoteUsdInPi(plan.priceUsd, quote.piUsdRate, 0);
  let recordedAmountPi = quoted.pricePi;
  let railUsed = "simulated_dev";

  if (rail.liveReady) {
    railUsed = "pi_live";
    try {
      const piRes = await fetch(`https://api.minepi.com/v2/payments/${encodeURIComponent(paymentId)}`, {
        headers: { Authorization: `Key ${rail.piApiKey}`, Accept: "application/json" },
      });
      if (!piRes.ok) {
        return json({ error: "Payment not found on Pi Network", code: "PAYMENT_NOT_FOUND" }, 404);
      }
      const record = await piRes.json();
      if (record.user_uid && record.user_uid !== user.uid) {
        return json(
          { error: "Payment does not belong to the authenticated Pi account", code: "FORBIDDEN" },
          403,
        );
      }
      if (record.status?.cancelled || record.status?.user_cancelled) {
        return json({ error: "Payment was cancelled on Pi Network", code: "PAYMENT_CANCELLED" }, 422);
      }
      if (!record.status?.transaction_verified || !record.transaction?.txid) {
        return json({ error: "Transaction is not verified on Pi Network", code: "TX_NOT_VERIFIED" }, 422);
      }
      if (record.transaction.txid !== txid) {
        return json({ error: "txid does not match Pi Network record", code: "TXID_MISMATCH" }, 422);
      }
      const expectedAmount = quoted.piAmount;
      const tolerance = Math.max(0.01, expectedAmount * 0.05);
      if (typeof record.amount !== "number" || Math.abs(record.amount - expectedAmount) > tolerance) {
        return json({ error: "Payment amount does not match selected plan", code: "AMOUNT_MISMATCH" }, 422);
      }
      recordedAmountPi = formatPi2(record.amount);

      if (isCompleteEndpoint) {
        const completeRes = await fetch(
          `https://api.minepi.com/v2/payments/${encodeURIComponent(paymentId)}/complete`,
          {
            method: "POST",
            headers: {
              Authorization: `Key ${rail.piApiKey}`,
              "Content-Type": "application/json",
              Accept: "application/json",
            },
            body: JSON.stringify({ txid }),
          },
        );
        if (!completeRes.ok) {
          return json({ error: "Pi Network could not complete this payment", code: "UPSTREAM_ERROR" }, 502);
        }
      }
    } catch {
      return json({ error: "Could not verify payment with Pi Network", code: "UPSTREAM_ERROR" }, 502);
    }
  }

  const nowIso = new Date().toISOString();
  const expiresAt =
    plan.cadence === "monthly" ? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString() : null;
  const recordId = `bill_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;

  try {
    await env.DB.prepare(
      `INSERT INTO billing_payments (id, payment_id, txid, pi_uid, username, plan_id, amount_pi, status, rail, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?)`,
    )
      .bind(recordId, paymentId, txid, user.uid, user.username, plan.id, recordedAmountPi, railUsed, nowIso)
      .run();
  } catch (err) {
    if (/unique|constraint/i.test(String(err))) {
      return json(
        {
          error: "This payment or transaction has already been processed.",
          code: "PAYMENT_ALREADY_PROCESSED",
        },
        409,
      );
    }
    throw err;
  }

  await env.DB.prepare(
    `INSERT INTO billing_entitlements (pi_uid, username, plan_id, status, last_payment_id, expires_at, updated_at)
     VALUES (?, ?, ?, 'active', ?, ?, ?)
     ON CONFLICT(pi_uid) DO UPDATE SET
       username = excluded.username,
       plan_id = excluded.plan_id,
       status = 'active',
       last_payment_id = excluded.last_payment_id,
       expires_at = excluded.expires_at,
       updated_at = excluded.updated_at`,
  )
    .bind(user.uid, user.username, plan.id, paymentId, expiresAt, nowIso)
    .run();

  return json({
    ok: true,
    entitlement: {
      planId: plan.id,
      status: "active",
      expiresAt,
      rail: railUsed,
    },
    paymentId,
    txid,
  });
}

export async function handleSupportBilling(request, env, rawApiPath, url, verifyJwt) {
  await ensureSupportBillingSchema(env.DB);
  const apiPath = rawApiPath.startsWith("/v1/billing") ? rawApiPath.slice(3) : rawApiPath;
  const method = request.method.toUpperCase();

  // ── SUPPORT ROUTES (7) ─────────────────────────────────────────────────────

  // 1. GET /support/items (public unauthenticated, strictly excludes private tickets)
  if (method === "GET" && apiPath === "/support/items") {
    const user = await optionalAuth(request, env, verifyJwt);
    const kindFilter = (url.searchParams.get("kind") || "").trim();
    const statusFilter = (url.searchParams.get("status") || "").trim();

    let sql = "SELECT * FROM support_items WHERE visibility = 'public'";
    const params = [];
    if (kindFilter === "bug" || kindFilter === "feature") {
      sql += " AND kind = ?";
      params.push(kindFilter);
    }
    if (statusFilter && VALID_STATUSES.has(statusFilter)) {
      sql += " AND status = ?";
      params.push(statusFilter);
    }
    sql += " ORDER BY upvotes DESC, created_at DESC";

    const rowsRes = await env.DB.prepare(sql).bind(...params).all();
    const rows = rowsRes.results || [];

    const voterKey = await resolveVoterKey(request, url, {}, user);
    const votesRes = await env.DB.prepare("SELECT item_id FROM support_votes WHERE voter_key = ?")
      .bind(voterKey)
      .all();
    const votedSet = new Set((votesRes.results || []).map((v) => v.item_id));

    return json({
      items: rows.map((row) => serializePublicItem(row, votedSet)),
      supportEmail: SUPPORT_EMAIL,
    });
  }

  // 2. GET /support/tickets (authenticated caller's own private tickets only)
  if (method === "GET" && apiPath === "/support/tickets") {
    const user = await optionalAuth(request, env, verifyJwt);
    if (!user) {
      return json({ error: "Sign in with Pi to view your private support tickets.", code: "UNAUTHORIZED" }, 401);
    }
    const rowsRes = await env.DB.prepare(
      "SELECT * FROM support_items WHERE visibility = 'private' AND owner_pi_uid = ? ORDER BY created_at DESC",
    )
      .bind(user.uid)
      .all();
    return json({
      tickets: (rowsRes.results || []).map(serializePrivateTicket),
      supportEmail: SUPPORT_EMAIL,
    });
  }

  // 6. GET /support/admin/items (fail-closed 503 unset / 403 invalid / 200 valid)
  if (method === "GET" && apiPath === "/support/admin/items") {
    const denied = checkSupportAdmin(request, env);
    if (denied) return denied;
    const rowsRes = await env.DB.prepare("SELECT * FROM support_items ORDER BY created_at DESC").all();
    return json({
      items: (rowsRes.results || []).map((row) =>
        row.visibility === "private" ? serializePrivateTicket(row) : serializePublicItem(row),
      ),
    });
  }

  // 7. PATCH /support/admin/items/:id (fail-closed 503 unset / 403 invalid / 200 valid)
  const adminPatchMatch = apiPath.match(new RegExp("^/support/admin/items/([^/]+)$"));
  if (method === "PATCH" && adminPatchMatch) {
    const denied = checkSupportAdmin(request, env);
    if (denied) return denied;
    const id = decodeURIComponent(adminPatchMatch[1]).trim();
    const payload = await readJsonBody(request);
    const status = typeof payload.status === "string" ? payload.status.trim() : undefined;
    const triageNote =
      typeof payload.triageNote === "string" ? payload.triageNote.trim().slice(0, 1000) : undefined;

    if (status !== undefined && !VALID_STATUSES.has(status)) {
      return json({ error: "Invalid status value", code: "VALIDATION_ERROR" }, 400);
    }

    const existing = await env.DB.prepare("SELECT * FROM support_items WHERE id = ? LIMIT 1").bind(id).first();
    if (!existing) {
      return json({ error: "Support item not found", code: "NOT_FOUND" }, 404);
    }

    const nextStatus = status ?? existing.status;
    const nextNote = triageNote !== undefined ? triageNote : existing.triage_note;
    const nowIso = new Date().toISOString();

    await env.DB.prepare(
      "UPDATE support_items SET status = ?, triage_note = ?, updated_at = ? WHERE id = ?",
    )
      .bind(nextStatus, nextNote, nowIso, id)
      .run();

    const updated = await env.DB.prepare("SELECT * FROM support_items WHERE id = ? LIMIT 1").bind(id).first();
    return json({
      item: updated.visibility === "private" ? serializePrivateTicket(updated) : serializePublicItem(updated),
    });
  }

  // 5. POST /support/items/:id/upvote (public items only, idempotent no double-counting)
  const upvoteMatch = apiPath.match(new RegExp("^/support/items/([^/]+)/upvote$"));
  if (method === "POST" && upvoteMatch) {
    const id = decodeURIComponent(upvoteMatch[1]).trim();
    const item = await env.DB.prepare(
      "SELECT * FROM support_items WHERE id = ? AND visibility = 'public' LIMIT 1",
    )
      .bind(id)
      .first();
    if (!item) {
      return json({ error: "Public support item not found", code: "NOT_FOUND" }, 404);
    }

    const user = await optionalAuth(request, env, verifyJwt);
    const body = await readJsonBody(request);
    const voterKey = await resolveVoterKey(request, url, body, user);
    const nowIso = new Date().toISOString();

    const ins = await env.DB.prepare(
      "INSERT OR IGNORE INTO support_votes (item_id, voter_key, created_at) VALUES (?, ?, ?)",
    )
      .bind(id, voterKey, nowIso)
      .run();

    const changes = ins?.meta?.changes ?? 0;
    if (changes === 0) {
      return json({ id, upvotes: Number(item.upvotes ?? 0), voted: true, alreadyVoted: true });
    }

    await env.DB.prepare("UPDATE support_items SET upvotes = upvotes + 1, updated_at = ? WHERE id = ?")
      .bind(nowIso, id)
      .run();
    const updated = await env.DB.prepare("SELECT upvotes FROM support_items WHERE id = ? LIMIT 1")
      .bind(id)
      .first();
    return json({ id, upvotes: Number(updated?.upvotes ?? 0), voted: true, alreadyVoted: false });
  }

  // 3. GET /support/items/:id (public readable unauth; private 401 unauth / 403 wrong owner / 200 owner)
  const itemGetMatch = apiPath.match(new RegExp("^/support/items/([^/]+)$"));
  if (method === "GET" && itemGetMatch) {
    const id = decodeURIComponent(itemGetMatch[1]).trim();
    const item = await env.DB.prepare("SELECT * FROM support_items WHERE id = ? LIMIT 1").bind(id).first();
    if (!item) {
      return json({ error: "Support item not found", code: "NOT_FOUND" }, 404);
    }

    if (item.visibility === "private") {
      const user = await optionalAuth(request, env, verifyJwt);
      if (!user) {
        return json({ error: "Sign in with Pi to view this private ticket.", code: "UNAUTHORIZED" }, 401);
      }
      if (!item.owner_pi_uid || item.owner_pi_uid !== user.uid) {
        return json(
          { error: "You do not have permission to view this private ticket.", code: "FORBIDDEN" },
          403,
        );
      }
      return json({ item: serializePrivateTicket(item) });
    }

    return json({ item: serializePublicItem(item) });
  }

  // 4. POST /support/items (create public bug/feature or authenticated private ticket)
  if (method === "POST" && apiPath === "/support/items") {
    const user = await optionalAuth(request, env, verifyJwt);
    const payload = await readJsonBody(request);
    const kind = typeof payload.kind === "string" ? payload.kind.trim().toLowerCase() : "feature";
    const requestedVisibility =
      typeof payload.visibility === "string" ? payload.visibility.trim().toLowerCase() : "";
    const title = typeof payload.title === "string" ? payload.title.trim() : "";
    const body = typeof payload.body === "string" ? payload.body.trim() : "";

    if (!VALID_KINDS.has(kind)) {
      return json({ error: "kind must be bug, feature, or ticket", code: "VALIDATION_ERROR" }, 400);
    }
    if (title.length < 3 || title.length > 140) {
      return json({ error: "Title must be between 3 and 140 characters", code: "VALIDATION_ERROR" }, 400);
    }
    if (body.length < 5 || body.length > 4000) {
      return json({ error: "Details must be between 5 and 4,000 characters", code: "VALIDATION_ERROR" }, 400);
    }

    const visibility = kind === "ticket" || requestedVisibility === "private" ? "private" : "public";
    if (visibility === "private" && !user) {
      return json({ error: "Sign in with Pi to submit a private support ticket.", code: "UNAUTHORIZED" }, 401);
    }

    const id = `sup_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const nowIso = new Date().toISOString();
    const ownerUsername = user?.username ?? (visibility === "public" ? "Community Pioneer" : null);

    await env.DB.prepare(
      `INSERT INTO support_items (id, kind, visibility, title, body, status, owner_pi_uid, owner_username, upvotes, triage_note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'open', ?, ?, 0, NULL, ?, ?)`,
    )
      .bind(id, kind, visibility, title, body, user?.uid ?? null, ownerUsername, nowIso, nowIso)
      .run();

    const created = await env.DB.prepare("SELECT * FROM support_items WHERE id = ? LIMIT 1").bind(id).first();
    return json(
      { item: visibility === "private" ? serializePrivateTicket(created) : serializePublicItem(created) },
      201,
    );
  }

  // ── BILLING ROUTES (5) ─────────────────────────────────────────────────────

  // 8. GET /billing/plans (public unauthenticated, live-quoted in Pi via PegPay)
  if (method === "GET" && apiPath === "/billing/plans") {
    const rail = getBillingRailState(env);
    const railReady = rail.liveReady || rail.simulatedAllowed;
    const quote = await fetchPegPayQuote(env);
    const plans = buildQuotedPlans(LUMINA_PLANS, quote);
    return json({
      plans,
      rateSource: quote.rateSource,
      quotedAt: quote.quotedAt,
      expiresAt: quote.expiresAt,
      quoteId: quote.quoteId,
      quoteProvider: "pegpay",
      railReady,
      railStatus: railReady ? "configured" : "unavailable",
      liveRailConfigured: rail.liveReady,
      nonCustodial: true,
      supportEmail: SUPPORT_EMAIL,
    });
  }

  // 9. GET /billing/entitlement (requires auth)
  if (method === "GET" && apiPath === "/billing/entitlement") {
    const user = await optionalAuth(request, env, verifyJwt);
    if (!user) {
      return json({ error: "Sign in with Pi to manage your Lumina Pro plan.", code: "UNAUTHORIZED" }, 401);
    }
    const ent = await env.DB.prepare("SELECT * FROM billing_entitlements WHERE pi_uid = ? LIMIT 1")
      .bind(user.uid)
      .first();
    const paysRes = await env.DB.prepare(
      "SELECT id, payment_id, txid, plan_id, amount_pi, status, rail, created_at FROM billing_payments WHERE pi_uid = ? ORDER BY created_at DESC",
    )
      .bind(user.uid)
      .all();

    return json({
      entitlement: ent
        ? {
            planId: ent.plan_id,
            status: ent.status,
            expiresAt: ent.expires_at ?? null,
            updatedAt: ent.updated_at,
          }
        : { planId: "free", status: "active", expiresAt: null, updatedAt: null },
      payments: (paysRes.results || []).map((p) => ({
        id: p.id,
        paymentId: p.payment_id,
        txid: p.txid,
        planId: p.plan_id,
        amountPi: p.amount_pi,
        status: p.status,
        rail: p.rail,
        createdAt: p.created_at,
      })),
    });
  }

  // 10. POST /billing/checkout (requires auth, fail-closed 503 when rails unset)
  if (method === "POST" && apiPath === "/billing/checkout") {
    const user = await optionalAuth(request, env, verifyJwt);
    if (!user) {
      return json({ error: "Sign in with Pi to manage your Lumina Pro plan.", code: "UNAUTHORIZED" }, 401);
    }
    const rail = getBillingRailState(env);
    if (!rail.liveReady && !rail.simulatedAllowed) {
      return json(
        {
          error: "Live Pi payment rail is not configured yet. Core PLU-Lumina tools remain free to use.",
          code: "BILLING_RAIL_UNAVAILABLE",
        },
        503,
      );
    }
    const payload = await readJsonBody(request);
    const planId = typeof payload.planId === "string" ? payload.planId.trim() : "";
    const plan = PAID_PLAN_MAP.get(planId);
    if (!plan) {
      return json({ error: "Unknown paid planId", code: "INVALID_PLAN" }, 400);
    }
    // Always compute & lock the Pi amount server-side — never trust client-supplied amounts.
    const lock = await createPegPayRateLock(plan.priceUsd, env);
    return json({
      planId: plan.id,
      planName: plan.name,
      amountPi: lock.pricePi,
      piAmount: lock.piAmount,
      rateSource: lock.rateSource,
      quoteId: lock.quoteId,
      expiresAt: lock.expiresAt,
      memo: `PLU-Lumina ${plan.name} (${user.username})`,
      rail: rail.liveReady ? "pi_live" : "simulated_dev",
      nonCustodialNotice: "Software subscription/add-on payment only. PLU-Lumina never holds user funds.",
    });
  }

  // 11. POST /billing/verify
  if (method === "POST" && apiPath === "/billing/verify") {
    const user = await optionalAuth(request, env, verifyJwt);
    return handleBillingVerifyOrComplete(request, env, user, false);
  }

  // 12. POST /billing/pi/complete
  if (method === "POST" && apiPath === "/billing/pi/complete") {
    const user = await optionalAuth(request, env, verifyJwt);
    return handleBillingVerifyOrComplete(request, env, user, true);
  }

  return json({ error: "Not found", code: "NOT_FOUND" }, 404);
}
