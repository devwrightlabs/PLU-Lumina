import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import worker from "../../../cloudflare/worker/src/legacy-worker.js";

function makeEnv() {
  const state = { databaseAccesses: 0 };
  const env = {
    LUMINA_JWT_SECRET: "local-test-secret-for-mobile-auth-32-chars",
    PI_API_URL: "https://pi.invalid",
    DB: {
      prepare() {
        state.databaseAccesses++;
        throw new Error("Unauthenticated request accessed the database");
      },
    },
  };
  return { env, state };
}

function post(path, body) {
  return new Request("https://plu-lumina.invalid" + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("auth endpoints reject a bare username without creating a session or reading user data", async (t) => {
  const { env, state } = makeEnv();
  const fetchMock = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Unexpected Pi verification request");
  });
  for (const [path, status] of [["/api/auth/pi", 401], ["/api/v1/auth/pi", 400]]) {
    const response = await worker.fetch(post(path, { username: "audit-user" }), env);
    assert.equal(response.status, status, path);
    const body = await response.json();
    assert.deepEqual(Object.keys(body).filter((key) => !["error", "code"].includes(key)), []);
  }
  assert.equal(fetchMock.mock.callCount(), 0);
  assert.equal(state.databaseAccesses, 0);
});

test("an unverified Pi token cannot create a session", async (t) => {
  const { env, state } = makeEnv();
  const fetchMock = t.mock.method(globalThis, "fetch", async () => new Response("{}", { status: 401 }));
  const response = await worker.fetch(post("/api/v1/auth/pi", { username: "audit-user", accessToken: "invalid-token" }), env);
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: "Pi Network could not verify the access token" });
  assert.equal(fetchMock.mock.callCount(), 1);
  assert.equal(fetchMock.mock.calls[0].arguments[0], "https://pi.invalid/v2/me");
  assert.equal(state.databaseAccesses, 0);
});

test("an unverified mobile demo token cannot fetch user data", async () => {
  const { env, state } = makeEnv();
  const me = await worker.fetch(new Request("https://plu-lumina.invalid/api/v1/me?username=audit-user", {
    headers: { Authorization: "Bearer demo_jwt_123" },
  }), env);
  assert.equal(me.status, 401, "/api/v1/me");
  const payments = await worker.fetch(new Request("https://plu-lumina.invalid/api/v1/users/uid_audit-user/payments", {
    headers: { Authorization: "Bearer demo_jwt_123" },
  }), env);
  assert.equal(payments.status, 410, "/api/v1/users/:uid/payments");
  assert.equal(state.databaseAccesses, 0);
});

test("mobile Connect screen blocks username sign-in", () => {
  const source = fs.readFileSync(new URL("../../lumina-mobile/app/(tabs)/connect.tsx", import.meta.url), "utf8");
  assert.match(source, /Sign-in is only available in Pi Browser\./);
  assert.match(source, /<Pressable\s+disabled\s+accessibilityRole="button"/);
  assert.doesNotMatch(source, /inputUsername|authenticateWithPi|demo_jwt_|setPiSession\s*,/);
});
