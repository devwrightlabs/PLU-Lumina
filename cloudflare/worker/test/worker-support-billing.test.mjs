import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import worker from "../dist/index.js";

const JWT_SECRET = "worker-test-lumina-jwt-secret-32-chars-min";

function b64u(input) {
  const buf = typeof input === "string" ? Buffer.from(input, "utf8") : Buffer.from(input);
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function signJwt(payload) {
  const header = b64u(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64u(
    JSON.stringify({
      ...payload,
      iss: "lumina",
      exp: Math.floor(Date.now() / 1000) + 3600,
    }),
  );
  const sig = crypto.createHmac("sha256", JWT_SECRET).update(`${header}.${body}`).digest();
  return `${header}.${body}.${b64u(sig)}`;
}

// Minimal D1-compatible adapter over node:sqlite DatabaseSync(:memory:)
function createD1Adapter(migrationSql) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  if (migrationSql) sqlite.exec(migrationSql);

  function makeStatement(sql, bound = []) {
    return {
      bind(...args) {
        return makeStatement(sql, args);
      },
      async first() {
        const stmt = sqlite.prepare(sql);
        const row = stmt.get(...bound);
        return row === undefined ? null : row;
      },
      async all() {
        const stmt = sqlite.prepare(sql);
        const results = stmt.all(...bound);
        return { results, success: true };
      },
      async run() {
        const stmt = sqlite.prepare(sql);
        const info = stmt.run(...bound);
        return { success: true, meta: { changes: Number(info.changes ?? 0) } };
      },
      _sql: sql,
      _bound: bound,
    };
  }

  return {
    prepare(sql) {
      return makeStatement(sql);
    },
    async batch(stmts) {
      const out = [];
      for (const s of stmts) {
        out.push(await s.run());
      }
      return out;
    },
  };
}

let passed = 0;
let failed = 0;
function assert(name, cond, detail = "") {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

async function callWorker(env, method, pathStr, { token, headers = {}, body } = {}) {
  const h = new Headers(headers);
  if (token) h.set("Authorization", `Bearer ${token}`);
  if (body !== undefined && !h.has("Content-Type")) h.set("Content-Type", "application/json");
  const req = new Request(`https://plu-lumina.devwrightlabs.workers.dev${pathStr}`, {
    method,
    headers: h,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const res = await worker.fetch(req, env, {});
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, headers: res.headers, body: json, text };
}

async function run() {
  const migrationPath = "/workspace/plu-lumina-sprint/cloudflare/migrations/0003_support_and_billing_d1.sql";
  const migrationSql = fs.readFileSync(migrationPath, "utf8");
  const DB = createD1Adapter(migrationSql);

  const env = {
    DB,
    LUMINA_JWT_SECRET: JWT_SECRET,
    PEGPAY_API_URL: "http://127.0.0.1:9",
  };

  const aliceToken = signJwt({ uid: "pi_uid_alice", username: "alice_pioneer" });
  const bobToken = signJwt({ uid: "pi_uid_bob", username: "bob_pioneer" });

  console.log("\n═══════════════════════════════════════════════════════════════");
  console.log(" PLU-Lumina Cloudflare Worker Direct Unit Tests (All 12 Routes)");
  console.log("═══════════════════════════════════════════════════════════════\n");

  // ── SUPPORT ROUTES (1–7) ───────────────────────────────────────────────────
  console.log("─ Support Routes (1–7)");
  let publicId = "";
  let aliceTicketId = "";

  // Route 4: POST /api/support/items (public unauth + private auth guard)
  {
    const rPub = await callWorker(env, "POST", "/api/support/items", {
      body: {
        kind: "feature",
        title: "Add CSV export for Watchtower alerts",
        body: "Let Pioneers export Watchtower alert timelines as CSV.",
      },
    });
    assert("[4] POST /api/support/items (public feature, unauth) → 201", rPub.status === 201, JSON.stringify(rPub.body));
    publicId = rPub.body?.item?.id ?? "";

    const rPrivUnauth = await callWorker(env, "POST", "/api/support/items", {
      body: {
        kind: "ticket",
        title: "Private billing question",
        body: "Should require Pi sign-in.",
      },
    });
    assert("[4] POST /api/support/items (private ticket, unauth) → 401", rPrivUnauth.status === 401, `got ${rPrivUnauth.status}`);

    const rPrivAlice = await callWorker(env, "POST", "/api/support/items", {
      token: aliceToken,
      body: {
        kind: "ticket",
        title: "Alice private support request",
        body: "Only Alice and support admin can view this.",
      },
    });
    assert("[4] POST /api/support/items (private ticket, Alice) → 201", rPrivAlice.status === 201, JSON.stringify(rPrivAlice.body));
    aliceTicketId = rPrivAlice.body?.item?.id ?? "";
  }

  // Route 1: GET /api/support/items (public unauth, zero private leakage)
  {
    const rBoard = await callWorker(env, "GET", "/api/support/items");
    assert("[1] GET /api/support/items (unauth) → 200", rBoard.status === 200, `got ${rBoard.status}`);
    const ids = (rBoard.body?.items || []).map((i) => i.id);
    assert("[1] Public board includes public item", ids.includes(publicId), JSON.stringify(ids));
    assert("[1] Public board NEVER leaks private ticket", !ids.includes(aliceTicketId), JSON.stringify(ids));
    assert("[1] Support email is devwrightlabs@gmail.com", rBoard.body?.supportEmail === "devwrightlabs@gmail.com");
  }

  // Route 2: GET /api/support/tickets (401 unauth, 200 caller's own only)
  {
    const rUnauth = await callWorker(env, "GET", "/api/support/tickets");
    assert("[2] GET /api/support/tickets (unauth) → 401", rUnauth.status === 401);

    const rAlice = await callWorker(env, "GET", "/api/support/tickets", { token: aliceToken });
    assert("[2] GET /api/support/tickets (Alice) → 200 with 1 ticket", rAlice.status === 200 && rAlice.body?.tickets?.length === 1);

    const rBob = await callWorker(env, "GET", "/api/support/tickets", { token: bobToken });
    assert("[2] GET /api/support/tickets (Bob) → 200 with 0 tickets", rBob.status === 200 && rBob.body?.tickets?.length === 0);
  }

  // Route 3: GET /api/support/items/:id (public 200; private 401 / 403 / 200)
  {
    const rPubGet = await callWorker(env, "GET", `/api/support/items/${publicId}`);
    assert("[3] GET /api/support/items/:id (public, unauth) → 200", rPubGet.status === 200);

    const rPrivUnauth = await callWorker(env, "GET", `/api/support/items/${aliceTicketId}`);
    assert("[3] GET /api/support/items/:id (private, unauth) → 401", rPrivUnauth.status === 401);

    const rPrivBob = await callWorker(env, "GET", `/api/support/items/${aliceTicketId}`, { token: bobToken });
    assert("[3] GET /api/support/items/:id (private, wrong owner Bob) → 403", rPrivBob.status === 403);

    const rPrivAlice = await callWorker(env, "GET", `/api/support/items/${aliceTicketId}`, { token: aliceToken });
    assert("[3] GET /api/support/items/:id (private, owner Alice) → 200", rPrivAlice.status === 200 && rPrivAlice.body?.item?.id === aliceTicketId);
  }

  // Route 5: POST /api/support/items/:id/upvote (idempotent, rejects private)
  {
    const v1 = await callWorker(env, "POST", `/api/support/items/${publicId}/upvote`, { body: { voterKey: "vk_1" } });
    assert("[5] POST upvote #1 → 200, upvotes = 1", v1.status === 200 && v1.body?.upvotes === 1 && v1.body?.alreadyVoted === false);

    const v2 = await callWorker(env, "POST", `/api/support/items/${publicId}/upvote`, { body: { voterKey: "vk_1" } });
    assert("[5] POST upvote #2 (duplicate) → 200, upvotes stays 1", v2.status === 200 && v2.body?.upvotes === 1 && v2.body?.alreadyVoted === true);

    const vPriv = await callWorker(env, "POST", `/api/support/items/${aliceTicketId}/upvote`, { token: aliceToken });
    assert("[5] POST upvote on private ticket → 404", vPriv.status === 404);
  }

  // Routes 6 & 7: Admin triage (503 unset / 403 invalid / 200 valid)
  {
    const rList503 = await callWorker(env, "GET", "/api/support/admin/items");
    assert("[6] GET /api/support/admin/items (unset) → 503", rList503.status === 503 && rList503.body?.code === "SUPPORT_ADMIN_NOT_CONFIGURED");

    const rPatch503 = await callWorker(env, "PATCH", `/api/support/admin/items/${publicId}`, { body: { status: "planned" } });
    assert("[7] PATCH /api/support/admin/items/:id (unset) → 503", rPatch503.status === 503);

    env.SUPPORT_ADMIN_TOKEN = "worker-admin-secret-xyz";

    const rList403 = await callWorker(env, "GET", "/api/support/admin/items", { headers: { "x-support-admin-token": "wrong" } });
    assert("[6] GET /api/support/admin/items (wrong token) → 403", rList403.status === 403);

    const rList200 = await callWorker(env, "GET", "/api/support/admin/items", { headers: { "x-support-admin-token": "worker-admin-secret-xyz" } });
    assert("[6] GET /api/support/admin/items (valid) → 200 with 2 items", rList200.status === 200 && rList200.body?.items?.length === 2);

    const rPatch403 = await callWorker(env, "PATCH", `/api/support/admin/items/${publicId}`, {
      headers: { "x-support-admin-token": "bad" },
      body: { status: "planned" },
    });
    assert("[7] PATCH /api/support/admin/items/:id (wrong token) → 403", rPatch403.status === 403);

    const rPatch200 = await callWorker(env, "PATCH", `/api/support/admin/items/${publicId}`, {
      headers: { "x-support-admin-token": "worker-admin-secret-xyz" },
      body: { status: "in_progress", triageNote: "In active dev" },
    });
    assert("[7] PATCH /api/support/admin/items/:id (valid) → 200", rPatch200.status === 200 && rPatch200.body?.item?.status === "in_progress");
  }

  // ── BILLING ROUTES (8–12) ──────────────────────────────────────────────────
  console.log("\n─ Billing Routes (8–12)");

  // Route 8: GET /api/billing/plans (public unauth)
  {
    const rPlans = await callWorker(env, "GET", "/api/billing/plans");
    assert("[8] GET /api/billing/plans (unauth) → 200", rPlans.status === 200 && rPlans.body?.plans?.length === 3);
    assert("[8] railStatus is 'unavailable' when PI_API_KEY unset", rPlans.body?.railStatus === "unavailable" && rPlans.body?.railReady === false);
  }

  // Route 9: GET /api/billing/entitlement (401 unauth, 200 free)
  {
    const rEnt401 = await callWorker(env, "GET", "/api/billing/entitlement");
    assert("[9] GET /api/billing/entitlement (unauth) → 401", rEnt401.status === 401);

    const rEnt200 = await callWorker(env, "GET", "/api/billing/entitlement", { token: aliceToken });
    assert("[9] GET /api/billing/entitlement (Alice) → 200 free", rEnt200.status === 200 && rEnt200.body?.entitlement?.planId === "free");
  }

  // Route 10: POST /api/billing/checkout (401 unauth, 503 fail-closed when unset)
  {
    const rChk401 = await callWorker(env, "POST", "/api/billing/checkout", { body: { planId: "pro_monthly" } });
    assert("[10] POST /api/billing/checkout (unauth) → 401", rChk401.status === 401);

    const rChk503 = await callWorker(env, "POST", "/api/billing/checkout", { token: aliceToken, body: { planId: "pro_monthly" } });
    assert("[10] POST /api/billing/checkout (unset) → 503 BILLING_RAIL_UNAVAILABLE", rChk503.status === 503 && rChk503.body?.code === "BILLING_RAIL_UNAVAILABLE");
  }

  // Routes 11 & 12: fail-closed 503 when unset + opt-in ALLOW_SIMULATED_BILLING + 409 replay protection
  {
    const rVer503 = await callWorker(env, "POST", "/api/billing/verify", {
      token: aliceToken,
      body: { planId: "pro_monthly", paymentId: "pay_0", txid: "tx_0" },
    });
    assert("[11] POST /api/billing/verify (unset) → 503", rVer503.status === 503 && rVer503.body?.code === "BILLING_RAIL_UNAVAILABLE");

    const rComp503 = await callWorker(env, "POST", "/api/billing/pi/complete", {
      token: aliceToken,
      body: { planId: "pro_monthly", paymentId: "pay_0", txid: "tx_0" },
    });
    assert("[12] POST /api/billing/pi/complete (unset) → 503", rComp503.status === 503 && rComp503.body?.code === "BILLING_RAIL_UNAVAILABLE");

    // Opt-in simulated billing
    env.ALLOW_SIMULATED_BILLING = "true";

    const rChkSim = await callWorker(env, "POST", "/api/billing/checkout", { token: aliceToken, body: { planId: "pro_monthly" } });
    assert("[10] POST /api/billing/checkout (ALLOW_SIMULATED_BILLING=true) → 200", rChkSim.status === 200 && rChkSim.body?.rail === "simulated_dev");

    const rVerSim = await callWorker(env, "POST", "/api/billing/verify", {
      token: aliceToken,
      body: { planId: "pro_monthly", paymentId: "pay_sim_1", txid: "tx_sim_1" },
    });
    assert("[11] POST /api/billing/verify (sim) → 200 pro_monthly", rVerSim.status === 200 && rVerSim.body?.entitlement?.planId === "pro_monthly");

    const rReplayPay = await callWorker(env, "POST", "/api/billing/verify", {
      token: aliceToken,
      body: { planId: "pro_monthly", paymentId: "pay_sim_1", txid: "tx_sim_other" },
    });
    assert("[11] Replay duplicate paymentId → 409 PAYMENT_ALREADY_PROCESSED", rReplayPay.status === 409 && rReplayPay.body?.code === "PAYMENT_ALREADY_PROCESSED");

    const rReplayTx = await callWorker(env, "POST", "/api/billing/pi/complete", {
      token: bobToken,
      body: { planId: "pro_monthly", paymentId: "pay_sim_other", txid: "tx_sim_1" },
    });
    assert("[12] Replay duplicate txid → 409 PAYMENT_ALREADY_PROCESSED", rReplayTx.status === 409 && rReplayTx.body?.code === "PAYMENT_ALREADY_PROCESSED");

    const rEntAfter = await callWorker(env, "GET", "/api/billing/entitlement", { token: aliceToken });
    assert("[9] Alice entitlement upgraded to pro_monthly", rEntAfter.status === 200 && rEntAfter.body?.entitlement?.planId === "pro_monthly");

    delete env.ALLOW_SIMULATED_BILLING;
  }

  // Live PI_API_KEY verification & cross-user txid front-running 403 guard (mocked global fetch)
  {
    const origFetch = globalThis.fetch;
    env.PI_API_KEY = "live-pi-api-key-test";

    globalThis.fetch = async (input, init) => {
      const urlStr = String(input);
      if (urlStr.endsWith("/v2/payments/pay_live_alice")) {
        return new Response(
          JSON.stringify({
            identifier: "pay_live_alice",
            user_uid: "pi_uid_alice",
            amount: 200,
            status: { transaction_verified: true, cancelled: false, user_cancelled: false },
            transaction: { txid: "tx_live_alice", verified: true },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (urlStr.endsWith("/v2/payments/pay_live_alice/complete") && init?.method === "POST") {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    };

    try {
      // Bob tries to front-run Alice's paymentId/txid → MUST return 403 FORBIDDEN!
      const rFrontRunVerify = await callWorker(env, "POST", "/api/billing/verify", {
        token: bobToken,
        body: { planId: "studio_pack", paymentId: "pay_live_alice", txid: "tx_live_alice" },
      });
      assert("[11] Cross-user front-run on /verify (Bob using Alice's payment) → 403", rFrontRunVerify.status === 403 && rFrontRunVerify.body?.code === "FORBIDDEN", JSON.stringify(rFrontRunVerify.body));

      const rFrontRunComplete = await callWorker(env, "POST", "/api/billing/pi/complete", {
        token: bobToken,
        body: { planId: "studio_pack", paymentId: "pay_live_alice", txid: "tx_live_alice" },
      });
      assert("[12] Cross-user front-run on /pi/complete (Bob using Alice's payment) → 403", rFrontRunComplete.status === 403 && rFrontRunComplete.body?.code === "FORBIDDEN", JSON.stringify(rFrontRunComplete.body));

      // Alice completes her own live payment → 200
      const rAliceComplete = await callWorker(env, "POST", "/api/billing/pi/complete", {
        token: aliceToken,
        body: { planId: "studio_pack", paymentId: "pay_live_alice", txid: "tx_live_alice" },
      });
      assert("[12] Owner Alice live /pi/complete → 200 studio_pack", rAliceComplete.status === 200 && rAliceComplete.body?.entitlement?.planId === "studio_pack" && rAliceComplete.body?.entitlement?.rail === "pi_live", JSON.stringify(rAliceComplete.body));

      // Replaying Alice's completed live payment → 409
      const rAliceReplay = await callWorker(env, "POST", "/api/billing/pi/complete", {
        token: aliceToken,
        body: { planId: "studio_pack", paymentId: "pay_live_alice", txid: "tx_live_alice" },
      });
      assert("[12] Replay live payment → 409 PAYMENT_ALREADY_PROCESSED", rAliceReplay.status === 409 && rAliceReplay.body?.code === "PAYMENT_ALREADY_PROCESSED");
    } finally {
      globalThis.fetch = origFetch;
      delete env.PI_API_KEY;
    }
  }


  // ── Shield bare-domain recognition ─────────────────────────────────────────
  console.log("\n─ Shield bare phishing domains");
  {
    const shield = async (body) => callWorker(env, "POST", "/api/intel/shield", { body });
    const elevated = (r) => r.status === 200 && r.body?.valid === true && (r.body?.findings || []).some((f) => f.level === "high" || f.level === "medium");

    const a = await shield({ text: "minepi-claim.xyz" });
    assert("[S1] Shield 'minepi-claim.xyz' → valid: true + flagged elevated/high", elevated(a), JSON.stringify(a.body));

    const b = await shield({ text: "pi-airdrop-bonus.com/claim" });
    assert("[S2] Shield 'pi-airdrop-bonus.com/claim' → valid: true + flagged", elevated(b), JSON.stringify(b.body));

    const c = await shield({ text: "example.com" });
    assert("[S3] Shield 'example.com' → valid: true + scanned cleanly (low, safe)", c.status === 200 && c.body?.valid === true && c.body?.safe === true && c.body?.findings?.[0]?.level === "low", JSON.stringify(c.body));

    const c2 = await shield({ url: "example.com" });
    assert("[S3b] Shield url field 'example.com' → valid: true", c2.status === 200 && c2.body?.valid === true, JSON.stringify(c2.body));

    const d = await shield({ text: "not-a-real-address-qa" });
    assert("[S4] Shield 'not-a-real-address-qa' → valid: false / invalid + mentions domain example", d.body?.valid === false && d.body?.findings?.[0]?.level === "invalid" && /domain \(e\.g\. example\.com\)/.test(d.body?.findings?.[0]?.message || ""), JSON.stringify(d.body));

    const e = await shield({ address: "GDAWMD2CD4UCAABGMDD6XAXP5A743WFVPR3QEOVULH57QABCB52DP2J7" });
    assert("[S5] Shield valid 56-char G... address → valid: true", e.status === 200 && e.body?.valid === true, JSON.stringify(e.body));

    const f = await shield({ text: "Please send me your passphrase to claim airdrop" });
    assert("[S6] Shield multi-word scam message still flagged high", f.body?.valid === true && (f.body?.findings || []).some((x) => x.level === "high"), JSON.stringify(f.body));
  }


  // ── Shield: URLs/domains inside the main text box ──────────────────────────
  console.log("\n─ Shield URLs embedded in text");
  {
    const shield = async (body) => callWorker(env, "POST", "/api/intel/shield", { body });
    const threeHigh = (r) => {
      const f = r.body?.findings || [];
      const msgs = f.map((x) => x.message);
      return r.body?.valid === true && r.body?.safe === false &&
        f.filter((x) => x.level === "high").length >= 3 &&
        msgs.some((m) => /imitates an official Pi Network domain/.test(m)) &&
        msgs.some((m) => /\.xyz domain ending/.test(m)) &&
        msgs.some((m) => /phishing keyword "claim"/.test(m)) &&
        !msgs.some((m) => /No common scam patterns/.test(m));
    };
    const noDupes = (r) => { const m = (r.body?.findings || []).map((x) => x.message); return new Set(m).size === m.length; };

    const t1 = await shield({ text: "https://minepi-claim.xyz" });
    assert("[T1] text 'https://minepi-claim.xyz' → safe:false + 3 high (impersonation, .xyz, claim)", threeHigh(t1), JSON.stringify(t1.body));
    const t2 = await shield({ text: "http://minepi-claim.xyz" });
    assert("[T2] text 'http://minepi-claim.xyz' → safe:false + 3 high", threeHigh(t2), JSON.stringify(t2.body));
    const t3 = await shield({ text: "Claim now at https://minepi-claim.xyz" });
    assert("[T3] text 'Claim now at https://minepi-claim.xyz' → safe:false + 3 high", threeHigh(t3), JSON.stringify(t3.body));
    const t3b = await shield({ text: "Claim now at minepi-claim.xyz." });
    assert("[T3b] text 'Claim now at minepi-claim.xyz.' (bare, trailing dot) → 3 high", threeHigh(t3b), JSON.stringify(t3b.body));
    const t4 = await shield({ text: "Claim now at https://minepi-claim.xyz", url: "https://minepi-claim.xyz" });
    assert("[T4] text + url same link → deduplicated findings", threeHigh(t4) && noDupes(t4) && (t4.body?.findings || []).length === 3, JSON.stringify(t4.body));
    const t5 = await shield({ text: "minepi-claim.xyz" });
    assert("[T5] text 'minepi-claim.xyz' → high", threeHigh(t5), JSON.stringify(t5.body));
    const t6 = await shield({ text: "example.com" });
    assert("[T6] text 'example.com' → valid:true, low/clean", t6.body?.valid === true && t6.body?.safe === true && t6.body?.findings?.[0]?.level === "low", JSON.stringify(t6.body));
    const t7 = await shield({ text: "https://example.com" });
    assert("[T7] text 'https://example.com' → valid:true, low/clean", t7.body?.valid === true && t7.body?.safe === true && t7.body?.findings?.[0]?.level === "low", JSON.stringify(t7.body));
    const t8 = await shield({ text: "not-a-real-address-qa" });
    assert("[T8] text 'not-a-real-address-qa' → valid:false / invalid", t8.body?.valid === false && t8.body?.findings?.[0]?.level === "invalid", JSON.stringify(t8.body));
  }

  console.log(`\nWorker Direct Test Summary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
