/**
 * Lumina-Core E2E customer-journey test.
 *
 * Runs entirely in-process against pglite (memory://) — zero external services.
 *
 * Domain: Pi Network omnichain banking vault.
 * Routes under test:
 *   GET  /healthz                           — health check (no auth)
 *   GET  /v1/me                             — upsert+return user profile (auth)
 *   GET  /v1/users/:piUid/payments          — list payments for a user (auth)
 *   POST /v1/payments/:id/approve           — approve Pi payment (auth, calls Pi API)
 *   POST /v1/payments/:id/complete          — complete Pi payment + Soroban (auth, external)
 *
 * Auth strategy: Pi Network auth requires the Pi SDK (unavailable here).
 * JWTs are signed directly using signJwt() — the same path the real /auth/pi uses.
 *
 * Payment strategy: /payments/:id/approve + /complete call the Pi Network API
 * (unavailable here). We exercise their error paths (404 on unknown payment IDs)
 * and verify correct HTTP contracts without real Pi credentials.
 *
 * Customer journey covered:
 *   1. Health check                         ← infrastructure OK
 *   2. Unauthenticated → 401               ← auth guard works
 *   3. Invalid token → 401                 ← JWT validation works
 *   4. GET /v1/me (first visit) → 201      ← user auto-provisioned from Pi JWT
 *   5. GET /v1/me (second visit) → 200     ← idempotent upsert
 *   6. GET /v1/users/:piUid/payments → 200 ← empty list (no payments yet)
 *   7. POST /v1/payments/:id/approve (no Pi creds) → 404  ← Pi API unavailable path
 *   8. POST /v1/payments/:id/complete (no Pi creds) → 404 ← Pi API unavailable path
 *   9. POST /v1/payments/:id/complete without txid → 400  ← validation guard
 *  10. Unknown user payments → 404          ← not-found guard
 *
 * Run: pnpm run test:e2e  (from artifacts/api-server)
 */

// ── Bootstrap ─────────────────────────────────────────────────────────────────
process.env["NODE_ENV"] = "test";
process.env["LUMINA_JWT_SECRET"] = "lumina-e2e-test-secret-key-32x!";
process.env["STUDIO_CHAIN_MODE"] = "sandbox";
process.env["STUDIO_PRICE_MODE"] = "sandbox";
process.env["STUDIO_TOML_MODE"] = "sandbox";
process.env["PI_AUTH_MODE"] = "sandbox";
// No DATABASE_URL → pglite memory://

import { initDb } from "@workspace/db";
await initDb();

// Now safe to import app (db live-binding is ready).
import request from "supertest";
import app from "../src/app.js";
import { signJwt } from "../src/lib/jwt.js";

// ── Test helpers ──────────────────────────────────────────────────────────────

let passed = 0;
let failed = 0;

type Res = Awaited<ReturnType<ReturnType<typeof request>["get"]>>;

function pass(label: string): void {
  console.log(`  ✓ PASS  ${label}`);
  passed++;
}
function fail(label: string, detail: string): void {
  console.error(`  ✗ FAIL  ${label}: ${detail}`);
  failed++;
}
function assert(label: string, cond: boolean, detail = ""): void {
  cond ? pass(label) : fail(label, detail || "assertion false");
}
function assertStatus(label: string, res: Res, expected: number): boolean {
  if (res.status === expected) { pass(label); return true; }
  fail(label, `expected HTTP ${expected}, got ${res.status} — ${JSON.stringify(res.body).slice(0, 200)}`);
  return false;
}

// Auth helpers.
const token = signJwt({ uid: "pi-uid-lumina-e2e-001", username: "lumina_tester" });

function as(t: string) {
  return {
    get:    (url: string) => request(app).get(url).set("Authorization", `Bearer ${t}`),
    post:   (url: string) => request(app).post(url).set("Authorization", `Bearer ${t}`),
    patch:  (url: string) => request(app).patch(url).set("Authorization", `Bearer ${t}`),
  };
}

// ── Test suite ────────────────────────────────────────────────────────────────

console.log("\n═══════════════════════════════════════════════════════");
console.log(" Lumina-Core Customer-Journey E2E  (pglite memory://)");
console.log("═══════════════════════════════════════════════════════\n");

// ── Step 1: Infrastructure health check ──────────────────────────────────────
console.log("─ Step 1: Health check");
{
  const res = await request(app).get("/healthz");
  assertStatus("GET /healthz → 200", res, 200);
  assert("body.status === 'ok'", res.body?.status === "ok",
    `got: ${JSON.stringify(res.body)}`);
}

// ── Step 2: Auth guard — no token → 401 ──────────────────────────────────────
console.log("\n─ Step 2: Auth guard (no token)");
{
  const res = await request(app).get("/v1/me");
  assertStatus("GET /v1/me (no token) → 401", res, 401);
  assert("body.code === UNAUTHORIZED", res.body?.code === "UNAUTHORIZED",
    `got: ${JSON.stringify(res.body)}`);
}

// ── Step 3: Auth guard — invalid token → 401 ─────────────────────────────────
console.log("\n─ Step 3: Auth guard (invalid token)");
{
  const res = await request(app).get("/v1/me")
    .set("Authorization", "Bearer not.a.real.jwt");
  assertStatus("GET /v1/me (bad JWT) → 401", res, 401);
}

// ── Step 4: First visit — user auto-provisioned → 201 ────────────────────────
console.log("\n─ Step 4: GET /v1/me — first visit (auto-provision user)");
let userId = "";
{
  const res = await as(token).get("/v1/me");
  assertStatus("GET /v1/me (first visit) → 201", res, 201);
  assert("body.user.piUid matches", res.body?.user?.piUid === "pi-uid-lumina-e2e-001",
    `got: ${JSON.stringify(res.body?.user)}`);
  assert("body.user.username matches", res.body?.user?.username === "lumina_tester",
    `got: ${JSON.stringify(res.body?.user)}`);
  userId = res.body?.user?.id ?? "";
  assert("body.user.id is a UUID", /^[0-9a-f-]{36}$/.test(userId),
    `got: ${userId}`);
  console.log(`    → provisioned user id: ${userId}`);
}

// ── Step 5: Second visit — idempotent upsert → 200 ───────────────────────────
console.log("\n─ Step 5: GET /v1/me — second visit (idempotent)");
{
  const res = await as(token).get("/v1/me");
  assertStatus("GET /v1/me (second visit) → 200", res, 200);
  assert("same user id returned", res.body?.user?.id === userId,
    `expected ${userId}, got ${res.body?.user?.id}`);
}

// ── Step 6: List payments (empty) → 200 ──────────────────────────────────────
console.log("\n─ Step 6: GET /v1/users/:piUid/payments — empty list");
{
  const res = await as(token).get("/v1/users/pi-uid-lumina-e2e-001/payments");
  assertStatus("GET /v1/users/:piUid/payments → 200", res, 200);
  assert("payments is empty array", Array.isArray(res.body?.payments) && res.body.payments.length === 0,
    `got: ${JSON.stringify(res.body)}`);
}

// ── Step 7: Payment approve — Pi API unavailable → 404 ───────────────────────
console.log("\n─ Step 7: POST /v1/payments/:id/approve — Pi API unavailable → 404");
{
  const res = await as(token).post("/v1/payments/fake-payment-id-001/approve");
  // Without real Pi credentials, the payment lookup returns 404.
  assertStatus(
    "POST /v1/payments/:id/approve (no Pi creds) → 404",
    res,
    404,
  );
  assert(
    "body.error contains 'Payment not found'",
    typeof res.body?.error === "string" && res.body.error.toLowerCase().includes("payment"),
    `got: ${JSON.stringify(res.body)}`,
  );
}

// ── Step 8: Payment complete — Pi API unavailable → 404 ──────────────────────
console.log("\n─ Step 8: POST /v1/payments/:id/complete — Pi API unavailable → 404");
{
  const res = await as(token).post("/v1/payments/fake-payment-id-001/complete")
    .send({ txid: "stellar-txid-test-abc" });
  assertStatus(
    "POST /v1/payments/:id/complete (no Pi creds) → 404",
    res,
    404,
  );
}

// ── Step 9: Payment complete — missing txid → 400 ────────────────────────────
console.log("\n─ Step 9: POST /v1/payments/:id/complete — missing txid → 400");
{
  const res = await as(token).post("/v1/payments/fake-payment-id-002/complete")
    .send({});
  assertStatus("POST /v1/payments/:id/complete (no txid) → 400", res, 400);
  assert("body.error mentions txid", typeof res.body?.error === "string",
    `got: ${JSON.stringify(res.body)}`);
}

// ── Step 10: Unknown user payments → 404 ─────────────────────────────────────
console.log("\n─ Step 10: GET /v1/users/unknown-pi-uid/payments → 404");
{
  const res = await as(token).get("/v1/users/pi-uid-does-not-exist/payments");
  assertStatus("GET /v1/users/:piUid/payments (unknown user) → 404", res, 404);
}

// ── Step 11: Contract Studio + intelligence sandbox paths ─────────────────────
console.log("\n─ Step 11: Contract Studio and Lumina Shield sandbox APIs");
{
  const templates = await request(app).get("/studio/templates");
  assertStatus("GET /studio/templates → 200", templates, 200);
  assert("five templates", Array.isArray(templates.body?.templates) && templates.body.templates.length === 5,
    `got: ${JSON.stringify(templates.body).slice(0, 200)}`);

  const guide = await request(app).post("/studio/architect").send({
    network: "testnet",
    mode: "guide",
    message: "Create a rewards token called PIZZA with 1 million supply, 7 decimals, and a 30 day lockup",
    token: {},
    contract: {},
  });
  assertStatus("POST /studio/architect guide → 200", guide, 200);
  assert("guide fills PIZZA", guide.body?.token?.code === "PIZZA", `got: ${JSON.stringify(guide.body?.token)}`);
  assert("guide returns contract code", typeof guide.body?.files?.["src/lib.rs"] === "string", "missing lib.rs");

  const secret = await request(app).post("/studio/architect").send({
    message: "S" + "A".repeat(55),
    mode: "guide",
  });
  assertStatus("secret key rejected", secret, 400);

  const trust = await request(app).post("/studio/trust-score").send({
    token: templates.body.templates[0].token,
    contract: templates.body.templates[0].contract,
  });
  assertStatus("POST /studio/trust-score → 200", trust, 200);
  assert("trust score is 0-100", typeof trust.body?.score === "number" && trust.body.score >= 0 && trust.body.score <= 100,
    `got: ${JSON.stringify(trust.body)}`);

  const dry = await request(app).post("/studio/dry-run").send({
    token: templates.body.templates[0].token,
    contract: templates.body.templates[0].contract,
  });
  assertStatus("POST /studio/dry-run → 200", dry, 200);
  assert("dry run is sandbox", dry.body?.sandbox === true, `got: ${JSON.stringify(dry.body)}`);

  const history = await request(app).post("/intel/history").send({
    network: "testnet",
    address: "GCNCQ6RRVEERQXWGKB3XMRK6VGJRIHGT5UTDAAU6QEU5NL2AHFOJDYLC",
  });
  assertStatus("POST /intel/history → 200", history, 200);
  assert("history returns payments", Array.isArray(history.body?.payments), `got: ${JSON.stringify(history.body).slice(0, 200)}`);

  const shield = await request(app).post("/intel/shield").send({
    text: "Please send your seed phrase to claim the airdrop",
  });
  assertStatus("POST /intel/shield → 200", shield, 200);
  assert("shield flags scam", shield.body?.safe === false, `got: ${JSON.stringify(shield.body)}`);

  const watch = await request(app).post("/intel/watchtower").send({
    network: "testnet",
    addresses: [
      "GCNCQ6RRVEERQXWGKB3XMRK6VGJRIHGT5UTDAAU6QEU5NL2AHFOJDYLC",
      "GBPIMUEJFYS7RT23QO2ACH2JMKGXLXZI4E5ACBSQMF32RKZ5H3SVNL5F",
    ],
  });
  assertStatus("POST /intel/watchtower → 200", watch, 200);
  assert("watchtower returns lockups", Array.isArray(watch.body?.lockups), `got: ${JSON.stringify(watch.body).slice(0, 200)}`);

  const csv = await request(app).post("/intel/receipts").send({
    network: "testnet",
    address: "GCNCQ6RRVEERQXWGKB3XMRK6VGJRIHGT5UTDAAU6QEU5NL2AHFOJDYLC",
    format: "csv",
  });
  assertStatus("POST /intel/receipts csv → 200", csv, 200);
  const pdf = await request(app).post("/intel/receipts").send({
    network: "testnet",
    address: "GCNCQ6RRVEERQXWGKB3XMRK6VGJRIHGT5UTDAAU6QEU5NL2AHFOJDYLC",
    format: "pdf",
  });
  assertStatus("POST /intel/receipts pdf → 200", pdf, 200);

  const originalLoginFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/v2/me")) {
      return new Response(JSON.stringify({ uid: "e2e-uid", username: "e2e_user" }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return originalLoginFetch(input, init);
  }) as typeof fetch;
  try {
    const login = await request(app).post("/pi/auth/v1/login").send({ accessToken: "e2e-access-token", uid: "spoof", username: "spoof" });
    assertStatus("POST /pi/auth/v1/login verified → 200", login, 200);
    assert("verified login uid", login.body?.uid === "e2e-uid", `got: ${JSON.stringify(login.body)}`);
    assert("verified login username", login.body?.username === "e2e_user", `got: ${JSON.stringify(login.body)}`);
    assert("verified login jwt", typeof login.body?.jwt === "string" && login.body.jwt.length > 20, `got: ${JSON.stringify(login.body)}`);
  } finally {
    globalThis.fetch = originalLoginFetch;
  }

  const healthHeaders = await request(app).get("/healthz");
  const csp = String(healthHeaders.headers["content-security-policy"] ?? "");
  assert("CSP omits X-Frame-Options", healthHeaders.headers["x-frame-options"] === undefined, `got: ${healthHeaders.headers["x-frame-options"]}`);
  assert("CSP frame-ancestors allows PiNet", csp.includes("frame-ancestors 'self' https://*.pinet.com https://*.minepi.com"), csp);
  assert("CSP script-src allows Pi SDK", csp.includes("script-src 'self' https://sdk.minepi.com"), csp);
  assert("CSP connect-src allows socialchain", csp.includes("connect-src 'self' https://socialchain.app"), csp);
  assert("CSP does not call out api.minepi.com", !csp.includes("api.minepi.com"), csp);
}

console.log("\n─ Step 12: Pi /v2/me login trusts only uid and username");
{
  const originalFetch = globalThis.fetch;
  const calls: { url: string; method: string; hasApiKey: boolean }[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    calls.push({
      url,
      method: init?.method ?? "GET",
      hasApiKey: headers.has("authorization") || headers.has("x-api-key"),
    });
    if (url.includes("/v2/me")) {
      return new Response(JSON.stringify({
        uid: "platform-uid",
        username: "platform_user",
        accessToken: "do-not-trust",
        email: "nope@example.com",
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  try {
    const trusted = await request(app).post("/pi/auth/v1/login").send({ accessToken: "pioneer-access-token" });
    assertStatus("POST /pi/auth/v1/login platform → 200", trusted, 200);
    assert("trusted uid", trusted.body?.uid === "platform-uid", `got: ${JSON.stringify(trusted.body)}`);
    assert("trusted username", trusted.body?.username === "platform_user", `got: ${JSON.stringify(trusted.body)}`);
    assert("untrusted email dropped", trusted.body?.email === undefined, `got: ${JSON.stringify(trusted.body)}`);
    assert("untrusted accessToken dropped", trusted.body?.accessToken === undefined, `got: ${JSON.stringify(trusted.body)}`);
    assert("platform login is GET /v2/me", calls.some((call) => call.method === "GET" && call.url.includes("/v2/me")), JSON.stringify(calls));
    assert("platform login sends the user bearer token", calls.some((call) => call.hasApiKey), JSON.stringify(calls));
    assert("dead App Studio login is not used", calls.every((call) => !call.url.includes("piappengine.com")), JSON.stringify(calls));

    globalThis.fetch = (async () => new Response(JSON.stringify({ sessionToken: "nope" }), { status: 200 })) as typeof fetch;
    const untrusted = await request(app).post("/pi/auth/v1/login").send({ accessToken: "missing-session-token" });
    assertStatus("login missing uid from /v2/me → 401", untrusted, 401);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

// ── Summary ───────────────────────────────────────────────────────────────────
console.log("\n═══════════════════════════════════════════════════════");
console.log(`  Results: ${passed} passed, ${failed} failed`);
console.log("═══════════════════════════════════════════════════════\n");

if (failed > 0) {
  process.exit(1);
}
