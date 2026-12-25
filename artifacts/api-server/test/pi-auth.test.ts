import test from "node:test";
import assert from "node:assert/strict";
import request from "supertest";

process.env.LUMINA_JWT_SECRET = process.env.LUMINA_JWT_SECRET || "test-lumina-jwt-secret-32-characters";
process.env.PI_API_URL = "http://127.0.0.1:9";

const { default: app } = await import("../src/app.ts");

test("express verifies accessToken with /v2/me and ignores spoofed uid/username", async () => {
  const original = globalThis.fetch;
  const calls: { url: string; method: string; auth: string | null }[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    calls.push({ url: String(input), method: init?.method ?? "GET", auth: headers.get("authorization") });
    return new Response(JSON.stringify({ uid: "pi-uid", username: "pi_user" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  try {
    const res = await request(app)
      .post("/api/v1/auth/pi")
      .send({ accessToken: "good-token", uid: "spoof-uid", username: "spoof_user" });
    assert.equal(res.status, 200);
    assert.equal(res.body.uid, "pi-uid");
    assert.equal(res.body.username, "pi_user");
    assert.equal(calls[0]?.method, "GET");
    assert.equal(calls[0]?.url, "http://127.0.0.1:9/v2/me");
    assert.equal(calls[0]?.auth, "Bearer good-token");
  } finally {
    globalThis.fetch = original;
  }
});

test("express rejects invalid /v2/me with 401 and missing token with 400", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response("nope", { status: 401 })) as typeof fetch;
  try {
    const bad = await request(app).post("/api/pi/auth/v1/login").send({ accessToken: "bad-token" });
    assert.equal(bad.status, 401);
    const missing = await request(app).post("/api/v1/auth/pi").send({});
    assert.equal(missing.status, 400);
  } finally {
    globalThis.fetch = original;
  }
});
