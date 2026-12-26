import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import worker from "../dist/index.js";

function createD1Adapter() {
  const sqlite = new DatabaseSync(":memory:");
  return {
    prepare(query) {
      return {
        _params: [],
        bind(...params) {
          this._params = params;
          return this;
        },
        async first() {
          const row = sqlite.prepare(query).get(...this._params);
          return row === undefined ? null : row;
        },
        async all() {
          return { results: sqlite.prepare(query).all(...this._params) };
        },
        async run() {
          const info = sqlite.prepare(query).run(...this._params);
          return { success: true, meta: { changes: info.changes, last_row_id: info.lastInsertRowid } };
        },
      };
    },
    async batch(statements) {
      const out = [];
      for (const s of statements) out.push(await s.run());
      return out;
    },
  };
}

async function signTestJwt(payload, secret) {
  const enc = new TextEncoder();
  const b64u = (buf) =>
    Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const header = b64u(enc.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const body = b64u(enc.encode(JSON.stringify({ ...payload, iss: "lumina", exp: Math.floor(Date.now() / 1000) + 3600 })));
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(`${header}.${body}`));
  return `${header}.${body}.${b64u(new Uint8Array(sig))}`;
}

function makeEnv(overrides = {}) {
  return {
    DB: createD1Adapter(),
    LUMINA_JWT_SECRET: "test-lumina-jwt-secret-32-characters",
    ...overrides,
  };
}

test("1. Live PegPay quote computes exact Pi amounts for $50 Lumina Pro and $100 Contract Studio Pack", async () => {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? "GET" });
    if (url === "https://pegpay.live.test/v1/dashboard/price") {
      return new Response(
        JSON.stringify({
          priceUsd: 0.25,
          piUsdRate: 0.25,
          isLive: true,
          source: "median(gate,okx,bitget)",
          fetchedAt: Date.now(),
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response("unexpected", { status: 500 });
  };
  try {
    for (const path of ["/api/billing/plans", "/api/v1/billing/plans"]) {
      const res = await worker.fetch(
        new Request("https://plu-lumina.devwrightlabs.workers.dev" + path),
        makeEnv({ PEGPAY_API_URL: "https://pegpay.live.test" }),
      );
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.rateSource, "pegpay");
      assert.equal(body.quoteProvider, "pegpay");
      assert.equal(body.railReady, false);

      const pro = body.plans.find((p) => p.id === "pro_monthly");
      const studio = body.plans.find((p) => p.id === "studio_pack");
      assert.equal(pro.piAmount, 200);
      assert.equal(pro.pricePi, "200.00");
      assert.equal(pro.displayPricePi, "~200.00 Pi / mo");
      assert.equal(pro.rateSource, "pegpay");

      assert.equal(studio.piAmount, 400);
      assert.equal(studio.pricePi, "400.00");
      assert.equal(studio.displayPricePi, "~400.00 Pi one-time");
      assert.equal(studio.rateSource, "pegpay");
    }
    assert.ok(calls.some((c) => c.method === "GET" && c.url === "https://pegpay.live.test/v1/dashboard/price"));
  } finally {
    globalThis.fetch = original;
  }
});

test("2. PegPay 500 or network failure falls back gracefully with valid positive Pi amounts and HTTP 200", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response("upstream error", { status: 500 });
  try {
    const res = await worker.fetch(
      new Request("https://plu-lumina.devwrightlabs.workers.dev/api/billing/plans"),
      makeEnv({ PEGPAY_API_URL: "https://pegpay.down.test" }),
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.rateSource, "fallback");
    const pro = body.plans.find((p) => p.id === "pro_monthly");
    const studio = body.plans.find((p) => p.id === "studio_pack");
    assert.equal(Number.isFinite(pro.piAmount) && pro.piAmount > 0, true);
    assert.equal(Number.isFinite(studio.piAmount) && studio.piAmount > 0, true);
    assert.equal(pro.pricePi, "100.00");
    assert.equal(studio.pricePi, "200.00");
    assert.equal(pro.displayPricePi.includes("NaN"), false);
  } finally {
    globalThis.fetch = original;
  }
});

test("3. Checkout preserves fail-closed 503 when rails unset and ignores spoofed client amounts when enabled", async () => {
  const env = makeEnv({ PEGPAY_API_URL: "https://pegpay.lock.test" });
  const token = await signTestJwt({ uid: "pi_alice", username: "alice" }, env.LUMINA_JWT_SECRET);

  // Fail-closed 503 when PI_API_KEY and ALLOW_SIMULATED_BILLING are unset
  const paused = await worker.fetch(
    new Request("https://plu-lumina.devwrightlabs.workers.dev/api/billing/checkout", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ planId: "pro_monthly", amountPi: "0.01", usdAmount: 1 }),
    }),
    env,
  );
  assert.equal(paused.status, 503);

  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url === "https://pegpay.lock.test/v1/quotes" && init?.method === "POST") {
      const reqBody = JSON.parse(String(init.body || "{}"));
      assert.equal(reqBody.usdAmount, 50);
      return new Response(
        JSON.stringify({
          quoteId: "q_lock_123",
          usdAmount: 50,
          piAmount: 204,
          piUsdRate: 0.25,
          buffer: 0.02,
          expiresAt: Date.now() + 90_000,
        }),
        { status: 201, headers: { "content-type": "application/json" } },
      );
    }
    return new Response("unexpected", { status: 500 });
  };
  try {
    const live = await worker.fetch(
      new Request("https://plu-lumina.devwrightlabs.workers.dev/api/v1/billing/checkout", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ planId: "pro_monthly", amountPi: "0.01", piAmount: 0.01, usdAmount: 0.5 }),
      }),
      makeEnv({
        PEGPAY_API_URL: "https://pegpay.lock.test",
        PEGPAY_API_KEY: "sk_test_pegpay_lock",
        PI_API_KEY: "pi_live_key_test",
      }),
    );
    assert.equal(live.status, 200);
    const body = await live.json();
    assert.equal(body.amountPi, "204.00");
    assert.equal(body.piAmount, 204);
    assert.equal(body.quoteId, "q_lock_123");
    assert.equal(body.rateSource, "pegpay");
  } finally {
    globalThis.fetch = original;
  }
});

test("4. Service binding PEGPAY quotes via https://pegpay.internal and never calls global fetch", async () => {
  const original = globalThis.fetch;
  let globalCalls = 0;
  globalThis.fetch = async () => {
    globalCalls += 1;
    return new Response("global fetch must not be used", { status: 599 });
  };
  const bindingCalls = [];
  const PEGPAY = {
    async fetch(url, init) {
      bindingCalls.push({ url: String(url), method: init?.method ?? "GET" });
      if (String(url) === "https://pegpay.internal/v1/dashboard/price") {
        return new Response(
          JSON.stringify({ piUsdRate: 0.25, priceUsd: 0.25, isLive: true, source: "median", fetchedAt: Date.now() }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("unexpected binding path", { status: 404 });
    },
  };
  try {
    const res = await worker.fetch(
      new Request("https://plu-lumina.devwrightlabs.workers.dev/api/billing/plans"),
      makeEnv({ PEGPAY, PEGPAY_API_URL: "https://pi-gateway-app.pages.dev" }),
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.rateSource, "pegpay");
    const pro = body.plans.find((p) => p.id === "pro_monthly");
    const studio = body.plans.find((p) => p.id === "studio_pack");
    assert.equal(pro.pricePi, "200.00");
    assert.equal(pro.displayPricePi, "~200.00 Pi / mo");
    assert.equal(studio.pricePi, "400.00");
    assert.equal(studio.displayPricePi, "~400.00 Pi one-time");
    assert.equal(globalCalls, 0);
    assert.equal(bindingCalls.length, 1);
    assert.equal(bindingCalls[0].url, "https://pegpay.internal/v1/dashboard/price");
    assert.equal(bindingCalls[0].method, "GET");
  } finally {
    globalThis.fetch = original;
  }
});

test("5. Service binding PEGPAY locks checkout via https://pegpay.internal/v1/quotes", async () => {
  const envBase = makeEnv();
  const token = await signTestJwt({ uid: "pi_alice", username: "alice" }, envBase.LUMINA_JWT_SECRET);
  const original = globalThis.fetch;
  let globalCalls = 0;
  globalThis.fetch = async () => {
    globalCalls += 1;
    return new Response("global fetch must not be used", { status: 599 });
  };
  const bindingCalls = [];
  const PEGPAY = {
    async fetch(url, init) {
      bindingCalls.push({
        url: String(url),
        method: init?.method ?? "GET",
        auth: new Headers(init?.headers).get("authorization"),
      });
      if (String(url) === "https://pegpay.internal/v1/quotes" && (init?.method ?? "GET") === "POST") {
        const reqBody = JSON.parse(String(init.body || "{}"));
        assert.equal(reqBody.usdAmount, 50);
        return new Response(
          JSON.stringify({
            quoteId: "q_binding_1",
            usdAmount: 50,
            piAmount: 204,
            piUsdRate: 0.25,
            buffer: 0.02,
            expiresAt: Date.now() + 90_000,
          }),
          { status: 201, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("unexpected binding path", { status: 404 });
    },
  };
  try {
    const res = await worker.fetch(
      new Request("https://plu-lumina.devwrightlabs.workers.dev/api/billing/checkout", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ planId: "pro_monthly", amountPi: "0.01", usdAmount: 1 }),
      }),
      makeEnv({
        PEGPAY,
        PEGPAY_API_KEY: "sk_test_binding_lock",
        PI_API_KEY: "pi_live_key_test",
      }),
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.amountPi, "204.00");
    assert.equal(body.quoteId, "q_binding_1");
    assert.equal(body.rateSource, "pegpay");
    assert.equal(globalCalls, 0);
    assert.equal(bindingCalls.length, 1);
    assert.equal(bindingCalls[0].url, "https://pegpay.internal/v1/quotes");
    assert.equal(bindingCalls[0].method, "POST");
    assert.equal(bindingCalls[0].auth, "Bearer sk_test_binding_lock");
  } finally {
    globalThis.fetch = original;
  }
});

test("6. Service binding 500 or throw logs a warning and falls back", async () => {
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  const warnings = [];
  console.warn = (...args) => {
    warnings.push(args.map(String).join(" "));
  };
  let globalCalls = 0;
  globalThis.fetch = async () => {
    globalCalls += 1;
    return new Response("global fetch must not be used", { status: 599 });
  };
  try {
    const status500 = await worker.fetch(
      new Request("https://plu-lumina.devwrightlabs.workers.dev/api/billing/plans"),
      makeEnv({
        PEGPAY: {
          async fetch() {
            return new Response("upstream", { status: 500 });
          },
        },
      }),
    );
    assert.equal(status500.status, 200);
    const body500 = await status500.json();
    assert.equal(body500.rateSource, "fallback");
    const pro = body500.plans.find((p) => p.id === "pro_monthly");
    assert.equal(Number.isFinite(pro.piAmount) && pro.piAmount > 0, true);

    const thrown = await worker.fetch(
      new Request("https://plu-lumina.devwrightlabs.workers.dev/api/billing/plans"),
      makeEnv({
        PEGPAY: {
          async fetch() {
            throw new Error("binding unavailable");
          },
        },
      }),
    );
    assert.equal(thrown.status, 200);
    const bodyThrow = await thrown.json();
    assert.equal(bodyThrow.rateSource, "fallback");
    assert.equal(globalCalls, 0);
    assert.ok(warnings.some((w) => w.includes("[pegpay]") && w.includes("500")));
    assert.ok(warnings.some((w) => w.includes("[pegpay]") && w.includes("binding unavailable")));
    assert.ok(warnings.every((w) => !w.includes("sk_") && !w.includes("Bearer")));
  } finally {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
  }
});
