import jwt from "jsonwebtoken";
import request from "supertest";

process.env["NODE_ENV"] = "test";
process.env["LUMINA_JWT_SECRET"] = "test-lumina-jwt-secret-32-chars-minimum";
delete process.env["SUPPORT_ADMIN_TOKEN"];
process.env["PEGPAY_API_URL"] = "http://127.0.0.1:9";
    delete process.env["PI_API_KEY"];
delete process.env["ALLOW_SIMULATED_BILLING"];

import { initDb } from "@workspace/db";
import app from "../src/app";

let passed = 0;
let failed = 0;

function assert(name: string, cond: boolean, detail = "") {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function makeToken(uid: string, username: string): string {
  return jwt.sign({ uid, username }, process.env["LUMINA_JWT_SECRET"]!, {
    expiresIn: "1h",
    issuer: "lumina",
  });
}

async function run() {
  await initDb();

  const aliceToken = makeToken("pi_uid_alice", "alice_pioneer");
  const bobToken = makeToken("pi_uid_bob", "bob_pioneer");

  console.log("\n═══════════════════════════════════════════════════════");
  console.log(" PLU-Lumina Support Hub & Billing Guard Test Suite");
  console.log("═══════════════════════════════════════════════════════\n");

  // ── 1. Security Headers & CSP ──────────────────────────────────────────────
  console.log("─ 1. PiNet CSP & Headers");
  {
    const res = await request(app).get("/api/billing/plans");
    assert("GET /api/billing/plans → 200", res.status === 200, `got ${res.status}`);
    const csp = String(res.headers["content-security-policy"] || "");
    assert("CSP contains PiNet frame-ancestors", csp.includes("frame-ancestors 'self' https://*.pinet.com https://*.minepi.com"), csp);
    assert("CSP allows sdk.minepi.com", csp.includes("script-src 'self' https://sdk.minepi.com"), csp);
    assert("No X-Frame-Options header", res.headers["x-frame-options"] === undefined, String(res.headers["x-frame-options"]));
  }

  // ── 2. Support Hub — Public Board & Private Ticket Isolation ───────────────
  console.log("\n─ 2. Support Hub — Public Board, Upvoting & Private Ownership Guards");
  let publicItemId = "";
  let aliceTicketId = "";

  {
    // Unauthenticated public post works
    const pubPost = await request(app)
      .post("/api/support/items")
      .send({
        kind: "feature",
        title: "Add batch wallet CSV upload",
        body: "Allow pasting multiple public Pi addresses into Watchtower at once.",
      });
    assert("POST /api/support/items (public feature, unauth) → 201", pubPost.status === 201, `got ${pubPost.status}`);
    publicItemId = pubPost.body?.item?.id ?? "";
    assert("Public item created with id", publicItemId.startsWith("sup_"), publicItemId);

    // Unauthenticated private ticket is rejected with 401
    const unauthTicket = await request(app)
      .post("/api/support/items")
      .send({
        kind: "ticket",
        title: "Private billing question",
        body: "I need help verifying my software license receipt.",
      });
    assert("POST /api/support/items (private ticket, unauth) → 401", unauthTicket.status === 401, `got ${unauthTicket.status}`);

    // Authenticated private ticket succeeds
    const aliceTicket = await request(app)
      .post("/api/support/items")
      .set("Authorization", `Bearer ${aliceToken}`)
      .send({
        kind: "ticket",
        title: "Alice private ticket",
        body: "Secret details only Alice and support should see.",
      });
    assert("POST /api/support/items (private ticket, Alice) → 201", aliceTicket.status === 201, `got ${aliceTicket.status}`);
    aliceTicketId = aliceTicket.body?.item?.id ?? "";

    // Public GET /api/support/items works unauthenticated and NEVER leaks private tickets
    const board = await request(app).get("/api/support/items");
    assert("GET /api/support/items (unauth) → 200", board.status === 200, `got ${board.status}`);
    const ids = (board.body?.items ?? []).map((i: { id: string }) => i.id);
    assert("Public board includes public feature", ids.includes(publicItemId), JSON.stringify(ids));
    assert("Public board NEVER leaks private ticket", !ids.includes(aliceTicketId), JSON.stringify(ids));
    assert("Support email is devwrightlabs@gmail.com", board.body?.supportEmail === "devwrightlabs@gmail.com");

    // Upvoting public item works + duplicate protection
    const v1 = await request(app)
      .post(`/api/support/items/${publicItemId}/upvote`)
      .send({ voterKey: "voter_1" });
    assert("First upvote → 200, upvotes = 1", v1.status === 200 && v1.body?.upvotes === 1 && v1.body?.alreadyVoted === false, JSON.stringify(v1.body));

    const v2 = await request(app)
      .post(`/api/support/items/${publicItemId}/upvote`)
      .send({ voterKey: "voter_1" });
    assert("Duplicate upvote blocked (upvotes stays 1)", v2.status === 200 && v2.body?.upvotes === 1 && v2.body?.alreadyVoted === true, JSON.stringify(v2.body));

    // Private ticket ownership guard: 401 unauth, 403 Bob, 200 Alice
    const getUnauth = await request(app).get(`/api/support/items/${aliceTicketId}`);
    assert("GET private ticket (unauth) → 401", getUnauth.status === 401, `got ${getUnauth.status}`);

    const getBob = await request(app)
      .get(`/api/support/items/${aliceTicketId}`)
      .set("Authorization", `Bearer ${bobToken}`);
    assert("GET private ticket (different user Bob) → 403", getBob.status === 403, `got ${getBob.status}`);

    const getAlice = await request(app)
      .get(`/api/support/items/${aliceTicketId}`)
      .set("Authorization", `Bearer ${aliceToken}`);
    assert("GET private ticket (owner Alice) → 200", getAlice.status === 200 && getAlice.body?.item?.id === aliceTicketId, JSON.stringify(getAlice.body));

    const listTicketsUnauth = await request(app).get("/api/support/tickets");
    assert("GET /api/support/tickets (unauth) → 401", listTicketsUnauth.status === 401, `got ${listTicketsUnauth.status}`);

    const listTicketsAlice = await request(app)
      .get("/api/support/tickets")
      .set("Authorization", `Bearer ${aliceToken}`);
    assert("GET /api/support/tickets (Alice) → 200 with 1 ticket", listTicketsAlice.status === 200 && listTicketsAlice.body?.tickets?.length === 1);
  }

  // ── 3. Support Admin Triage — Fail-Closed 503 / 403 / 200 ─────────────────
  console.log("\n─ 3. Support Admin Triage (503 unset / 403 invalid / 200 valid)");
  {
    delete process.env["SUPPORT_ADMIN_TOKEN"];
    const unsetRes = await request(app)
      .patch(`/api/support/admin/items/${publicItemId}`)
      .send({ status: "planned", triageNote: "Scheduled for next sprint" });
    assert("PATCH admin triage when SUPPORT_ADMIN_TOKEN unset → 503", unsetRes.status === 503 && unsetRes.body?.code === "SUPPORT_ADMIN_NOT_CONFIGURED", JSON.stringify(unsetRes.body));

    process.env["SUPPORT_ADMIN_TOKEN"] = "super-secret-admin-token-999";
    const missingTok = await request(app)
      .patch(`/api/support/admin/items/${publicItemId}`)
      .send({ status: "planned" });
    assert("PATCH admin triage with missing token → 403", missingTok.status === 403, `got ${missingTok.status}`);

    const badTok = await request(app)
      .patch(`/api/support/admin/items/${publicItemId}`)
      .set("x-support-admin-token", "wrong-token")
      .send({ status: "planned" });
    assert("PATCH admin triage with wrong token → 403", badTok.status === 403, `got ${badTok.status}`);

    const goodTok = await request(app)
      .patch(`/api/support/admin/items/${publicItemId}`)
      .set("x-support-admin-token", "super-secret-admin-token-999")
      .send({ status: "planned", triageNote: "Shipped in next release" });
    assert("PATCH admin triage with valid token → 200", goodTok.status === 200 && goodTok.body?.item?.status === "planned", JSON.stringify(goodTok.body));
  }

  // ── 4. Billing Foundation — Fail-Closed 503, Replay Protection 409, Opt-In Sim ─
  console.log("\n─ 4. Non-Custodial Billing (503 fail-closed, 409 replay protection, opt-in sim)");
  {
    delete process.env["PI_API_KEY"];
    delete process.env["ALLOW_SIMULATED_BILLING"];

    const checkout503 = await request(app)
      .post("/api/billing/checkout")
      .set("Authorization", `Bearer ${aliceToken}`)
      .send({ planId: "pro_monthly" });
    assert("POST /api/billing/checkout when PI_API_KEY unset → 503", checkout503.status === 503 && checkout503.body?.code === "BILLING_RAIL_UNAVAILABLE", JSON.stringify(checkout503.body));

    const verify503 = await request(app)
      .post("/api/billing/verify")
      .set("Authorization", `Bearer ${aliceToken}`)
      .send({ planId: "pro_monthly", paymentId: "pay_1", txid: "tx_1" });
    assert("POST /api/billing/verify when PI_API_KEY unset → 503", verify503.status === 503 && verify503.body?.code === "BILLING_RAIL_UNAVAILABLE", JSON.stringify(verify503.body));

    // Enable explicit opt-in dev simulation flag
    process.env["ALLOW_SIMULATED_BILLING"] = "true";

    const checkoutSim = await request(app)
      .post("/api/billing/checkout")
      .set("Authorization", `Bearer ${aliceToken}`)
      .send({ planId: "pro_monthly" });
    assert("POST /api/billing/checkout with ALLOW_SIMULATED_BILLING=true → 200", checkoutSim.status === 200 && checkoutSim.body?.rail === "simulated_dev", JSON.stringify(checkoutSim.body));

    const firstVerify = await request(app)
      .post("/api/billing/verify")
      .set("Authorization", `Bearer ${aliceToken}`)
      .send({ planId: "pro_monthly", paymentId: "pay_unique_001", txid: "tx_unique_001" });
    assert("First simulated payment verify → 200 & grants pro_monthly", firstVerify.status === 200 && firstVerify.body?.entitlement?.planId === "pro_monthly", JSON.stringify(firstVerify.body));

    // Replay same paymentId → 409
    const replayPayId = await request(app)
      .post("/api/billing/verify")
      .set("Authorization", `Bearer ${aliceToken}`)
      .send({ planId: "pro_monthly", paymentId: "pay_unique_001", txid: "tx_different_002" });
    assert("Replay same paymentId → 409 PAYMENT_ALREADY_PROCESSED", replayPayId.status === 409 && replayPayId.body?.code === "PAYMENT_ALREADY_PROCESSED", JSON.stringify(replayPayId.body));

    // Replay same txid with different paymentId → 409
    const replayTxId = await request(app)
      .post("/api/billing/verify")
      .set("Authorization", `Bearer ${bobToken}`)
      .send({ planId: "pro_monthly", paymentId: "pay_different_002", txid: "tx_unique_001" });
    assert("Replay same txid → 409 PAYMENT_ALREADY_PROCESSED", replayTxId.status === 409 && replayTxId.body?.code === "PAYMENT_ALREADY_PROCESSED", JSON.stringify(replayTxId.body));

    // Clean up flag & test cross-user txid front-running 403 guard with mocked live Pi API
    delete process.env["ALLOW_SIMULATED_BILLING"];
    process.env["PI_API_KEY"] = "test-live-pi-key";
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          identifier: "pay_alice_live_express",
          user_uid: "pi_uid_alice",
          amount: 100,
          status: { transaction_verified: true, cancelled: false, user_cancelled: false },
          transaction: { txid: "tx_alice_live_express", verified: true },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as typeof fetch;
    try {
      const frontRun = await request(app)
        .post("/api/billing/verify")
        .set("Authorization", `Bearer ${bobToken}`)
        .send({ planId: "pro_monthly", paymentId: "pay_alice_live_express", txid: "tx_alice_live_express" });
      assert("Cross-user txid front-run on /api/billing/verify → 403 FORBIDDEN", frontRun.status === 403 && frontRun.body?.code === "FORBIDDEN", JSON.stringify(frontRun.body));
    } finally {
      globalThis.fetch = origFetch;
      delete process.env["PI_API_KEY"];
    }
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
  process.exit(0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
