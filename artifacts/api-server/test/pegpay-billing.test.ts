import test from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import jwt from "jsonwebtoken";

process.env.LUMINA_JWT_SECRET = process.env.LUMINA_JWT_SECRET || "test-lumina-jwt-secret-32-characters";

const { default: app } = await import("../src/app.ts");
const { resetPegPayRateCache } = await import("../src/lib/pegpay.ts");

const aliceToken = jwt.sign(
  { uid: "pi_uid_alice_pegpay", username: "alice_pegpay" },
  process.env.LUMINA_JWT_SECRET,
  { expiresIn: "1h", issuer: "lumina" },
);

test("1. Express /api/billing/plans and /api/v1/billing/plans compute live PegPay Pi quotes", async () => {
  resetPegPayRateCache();
  process.env.PEGPAY_API_URL = "https://pegpay.express-live.test";
  delete process.env.PI_API_KEY;
  delete process.env.ALLOW_SIMULATED_BILLING;

  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    if (String(input) === "https://pegpay.express-live.test/v1/dashboard/price") {
      return new Response(
        JSON.stringify({ piUsdRate: 0.25, isLive: true, source: "median(gate,okx,bitget)", fetchedAt: Date.now() }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response("unexpected", { status: 500 });
  }) as typeof fetch;

  try {
    for (const path of ["/api/billing/plans", "/api/v1/billing/plans"]) {
      const res = await request(app).get(path);
      assert.equal(res.status, 200);
      assert.equal(res.body.rateSource, "pegpay");
      const pro = res.body.plans.find((p: { id: string }) => p.id === "pro_monthly");
      const studio = res.body.plans.find((p: { id: string }) => p.id === "studio_pack");
      assert.equal(pro.pricePi, "200.00");
      assert.equal(pro.displayPricePi, "~200.00 Pi / mo");
      assert.equal(studio.pricePi, "400.00");
      assert.equal(studio.displayPricePi, "~400.00 Pi one-time");
    }
  } finally {
    globalThis.fetch = original;
  }
});

test("2. Express falls back gracefully when PegPay is unreachable", async () => {
  resetPegPayRateCache();
  process.env.PEGPAY_API_URL = "https://pegpay.express-down.test";
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response("down", { status: 503 })) as typeof fetch;

  try {
    const res = await request(app).get("/api/billing/plans");
    assert.equal(res.status, 200);
    assert.equal(res.body.rateSource, "fallback");
    const pro = res.body.plans.find((p: { id: string }) => p.id === "pro_monthly");
    const studio = res.body.plans.find((p: { id: string }) => p.id === "studio_pack");
    assert.equal(pro.pricePi, "100.00");
    assert.equal(studio.pricePi, "200.00");
  } finally {
    globalThis.fetch = original;
  }
});

test("3. Express checkout locks Pi amount server-side, ignores spoofed amounts, and fails closed when paused", async () => {
  resetPegPayRateCache();
  process.env.PEGPAY_API_URL = "https://pegpay.express-lock.test";
  delete process.env.PI_API_KEY;
  delete process.env.ALLOW_SIMULATED_BILLING;

  const paused = await request(app)
    .post("/api/billing/checkout")
    .set("Authorization", `Bearer ${aliceToken}`)
    .send({ planId: "studio_pack", amountPi: "0.01", usdAmount: 1 });
  assert.equal(paused.status, 503);

  process.env.PI_API_KEY = "pi_live_express_test";
  process.env.PEGPAY_API_KEY = "sk_test_pegpay_express";
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === "https://pegpay.express-lock.test/v1/quotes" && init?.method === "POST") {
      const body = JSON.parse(String(init.body || "{}"));
      assert.equal(body.usdAmount, 100);
      return new Response(
        JSON.stringify({
          quoteId: "q_express_456",
          usdAmount: 100,
          piAmount: 408,
          piUsdRate: 0.25,
          buffer: 0.02,
          expiresAt: Date.now() + 90_000,
        }),
        { status: 201, headers: { "content-type": "application/json" } },
      );
    }
    return new Response("unexpected", { status: 500 });
  }) as typeof fetch;

  try {
    const res = await request(app)
      .post("/api/v1/billing/checkout")
      .set("Authorization", `Bearer ${aliceToken}`)
      .send({ planId: "studio_pack", amountPi: "0.01", piAmount: 0.01, usdAmount: 1 });
    assert.equal(res.status, 200);
    assert.equal(res.body.amountPi, "408.00");
    assert.equal(res.body.piAmount, 408);
    assert.equal(res.body.quoteId, "q_express_456");
    assert.equal(res.body.rateSource, "pegpay");
  } finally {
    globalThis.fetch = original;
    delete process.env.PI_API_KEY;
    delete process.env.PEGPAY_API_KEY;
  }
});
