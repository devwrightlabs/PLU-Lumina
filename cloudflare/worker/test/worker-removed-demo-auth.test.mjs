import test, { beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import worker from "../dist/index.js";

const SECRET = "test-lumina-jwt-secret-32-characters";
const originalFetch = globalThis.fetch;
let calls;
let piStatus;

beforeEach(() => {
  calls = [];
  piStatus = 200;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? "GET", authorization: new Headers(init?.headers).get("authorization") });
    if (url === "https://api.minepi.com/v2/me") {
      return Response.json(piStatus === 200 ? { uid: "pi-real-user", username: "real_user" } : { error: "invalid" }, { status: piStatus });
    }
    throw new Error("Unexpected network request: " + url);
  };
});
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function setup(overrides = {}) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE users (
      id TEXT PRIMARY KEY, pi_uid TEXT UNIQUE, username TEXT NOT NULL,
      wallet_address TEXT, is_verified INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    INSERT INTO users (id, pi_uid, username, is_verified, created_at, updated_at)
      VALUES ('real', 'existing-real-user', 'existing', 1, 'now', 'now'),
             ('demo', 'sandbox_0123456789abcdef', 'demo_012345', 1, 'now', 'now');
  `);
  const adapter = {
    prepare(query) {
      return {
        params: [],
        bind(...params) { this.params = params; return this; },
        async first() { return sqlite.prepare(query).get(...this.params) ?? null; },
        async all() { return { results: sqlite.prepare(query).all(...this.params) }; },
        async run() {
          const info = sqlite.prepare(query).run(...this.params);
          return { success: true, meta: { changes: info.changes } };
        },
      };
    },
    async batch(statements) {
      const out = [];
      for (const statement of statements) out.push(await statement.run());
      return out;
    },
  };
  const env = {
    DB: adapter,
    LUMINA_JWT_SECRET: SECRET,
    LUMINA_SANDBOX: "true",
    PI_DEPOSITS_ENABLED: "false",
    SUPPORT_ADMIN_TOKEN: "test-admin",
    ...overrides,
  };
  return {
    sqlite,
    env,
    changes: () => sqlite.prepare("SELECT total_changes() AS n").get().n,
    users: () => sqlite.prepare("SELECT pi_uid FROM users ORDER BY pi_uid").all().map((r) => r.pi_uid),
  };
}

async function send(env, method, path, { body, token, headers = {} } = {}) {
  const h = new Headers(headers);
  if (body !== undefined) h.set("content-type", "application/json");
  if (token) h.set("authorization", "Bearer " + token);
  const res = await worker.fetch(
    new Request("http://localhost" + path, {
      method,
      headers: h,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    env,
    {},
  );
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}

function signedToken(uid, secret = SECRET) {
  const enc = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const input = enc({ alg: "HS256", typ: "JWT" }) + "." + enc({ uid, username: uid, iss: "lumina", iat: now, exp: now + 3600 });
  return input + "." + createHmac("sha256", secret).update(input).digest("base64url");
}

function assertNoSession(result) {
  const text = JSON.stringify(result.data);
  assert.equal(/"(jwt|luminaJwt|token|session)"\s*:/.test(text), false, text);
  assert.equal(result.status >= 200 && result.status < 300, false, JSON.stringify(result));
}

test("POST /api/v1/auth/sandbox-demo returns 404 even with LUMINA_SANDBOX=true", async () => {
  for (const sandbox of ["true", "false", undefined]) {
    const db = setup({ LUMINA_SANDBOX: sandbox });
    const before = db.changes();
    for (const path of ["/api/v1/auth/sandbox-demo", "/v1/auth/sandbox-demo"]) {
      for (const headers of [{}, { origin: "https://sandbox.minepi.com", referer: "https://sandbox.minepi.com/" }]) {
        const result = await send(db.env, "POST", path, { body: {}, headers });
        assert.equal(result.status, 404);
        assertNoSession(result);
      }
      const loggedIn = await send(db.env, "POST", path, { token: signedToken("existing-real-user"), body: {} });
      assert.equal(loggedIn.status, 404);
    }
    assert.equal(db.changes(), before);
    assert.deepEqual(db.users(), ["existing-real-user", "sandbox_0123456789abcdef"]);
    const status = await send(db.env, "GET", "/api/v1/system/status");
    assert.equal(status.data.sandboxDemo, false);
  }
  assert.deepEqual(calls, []);
});

test("requests without a verified token get no session", async () => {
  const db = setup();
  const before = db.changes();
  const userRows = db.users();

  for (const path of ["/api/v1/auth/pi", "/api/pi/auth/v1/login"]) {
    for (const body of [undefined, {}, { username: "existing" }, { accessToken: "" }, { accessToken: "  " }, { accessToken: 123 }]) {
      const result = await send(db.env, "POST", path, { body });
      assert.equal(result.status, 400, JSON.stringify(result));
      assertNoSession(result);
    }
  }
  assert.deepEqual(calls, []);

  piStatus = 401;
  for (const path of ["/api/v1/auth/pi", "/api/pi/auth/v1/login"]) {
    const result = await send(db.env, "POST", path, { body: { accessToken: "invalid-pi-token" } });
    assert.equal(result.status, 401);
    assertNoSession(result);
  }

  for (const path of ["/api/v1/auth/demo", "/api/v1/auth/guest"]) {
    const result = await send(db.env, "POST", path, { body: { uid: "existing-real-user", username: "existing" } });
    assertNoSession(result);
  }

  const protectedRoutes = [
    ["GET", "/api/v1/me"],
    ["GET", "/api/v1/users/existing-real-user/payments"],
    ["GET", "/api/v1/users/existing-real-user/balance"],
    ["GET", "/api/v1/withdrawals"],
    ["POST", "/api/v1/withdrawals"],
    ["GET", "/api/studio/tokens"],
    ["GET", "/api/support/tickets"],
    ["GET", "/api/billing/entitlement"],
  ];
  for (const token of [undefined, "unverified", signedToken("existing-real-user", "wrong-secret")]) {
    for (const [method, path] of protectedRoutes) {
      const result = await send(db.env, method, path, { token, body: method === "POST" ? { amount: 1 } : undefined });
      assert.equal(result.status, 401, method + " " + path + " " + JSON.stringify(result));
      assertNoSession(result);
    }
  }
  assert.deepEqual(db.users(), userRows);
  assert.equal(db.changes(), before);
});

test("previously issued demo tokens and demo-only seeding are rejected", async () => {
  const db = setup();
  const demo = signedToken("sandbox_0123456789abcdef");
  const routes = [
    ["GET", "/api/v1/me"],
    ["GET", "/api/v1/users/sandbox_0123456789abcdef/balance"],
    ["GET", "/api/v1/withdrawals"],
    ["POST", "/api/v1/withdrawals"],
    ["GET", "/api/studio/tokens"],
    ["POST", "/api/studio/tokens"],
    ["GET", "/api/support/tickets"],
    ["GET", "/api/billing/entitlement"],
    ["POST", "/api/billing/checkout"],
  ];
  for (const [method, path] of routes) {
    const result = await send(db.env, method, path, { token: demo, body: method === "POST" ? {} : undefined });
    assert.equal(result.status, 401, method + " " + path + " " + JSON.stringify(result));
  }
  for (const token of [undefined, demo, signedToken("existing-real-user")]) {
    const seed = await send(db.env, "POST", "/api/v1/sandbox/seed-deposit", { token, body: { amount: 25 } });
    assert.equal(seed.status, 404);
  }
  const me = await send(db.env, "GET", "/api/v1/me", { token: demo });
  assert.equal(me.status, 401);
  const tickets = await send(db.env, "GET", "/api/support/tickets", { token: demo });
  assert.equal(tickets.status, 401);
  assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM support_items").get().n, 0);
});

test("real /api/v1/auth/pi requires a token and verifies it with /v2/me", async () => {
  const db = setup();
  const missing = await send(db.env, "POST", "/api/v1/auth/pi", { body: {} });
  assert.equal(missing.status, 400);
  assertNoSession(missing);
  assert.equal(calls.length, 0);

  const result = await send(db.env, "POST", "/api/v1/auth/pi", {
    body: { accessToken: "  verified-pi-token  ", uid: "spoofed", username: "spoofed" },
  });
  assert.equal(result.status, 200);
  assert.equal(result.data.uid, "pi-real-user");
  assert.equal(result.data.username, "real_user");
  assert.deepEqual(calls, [{
    url: "https://api.minepi.com/v2/me",
    method: "GET",
    authorization: "Bearer verified-pi-token",
  }]);
  const me = await send(db.env, "GET", "/api/v1/me", { token: result.data.jwt });
  assert.equal(me.status, 200);
  assert.equal(me.data.user.piUid, "pi-real-user");
});

test("Worker config disables sandbox mode", () => {
  const config = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");
  assert.match(config, /^LUMINA_SANDBOX\s*=\s*"false"\s*$/m);
});

test("with LUMINA_SANDBOX=false, withdrawals return 503 WITHDRAWALS_DISABLED without changing the ledger", async () => {
  const db = setup({ LUMINA_SANDBOX: "false" });
  db.sqlite.exec(`
CREATE TABLE payments (pi_uid TEXT, amount_pi TEXT, status TEXT);
CREATE TABLE withdrawals (id TEXT PRIMARY KEY, pi_uid TEXT NOT NULL, destination_address TEXT NOT NULL, amount TEXT NOT NULL, currency TEXT NOT NULL, status TEXT NOT NULL, txid TEXT, pi_payment_id TEXT, idempotency_key TEXT UNIQUE, error_message TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE user_balances (pi_uid TEXT PRIMARY KEY, available_micros INTEGER NOT NULL CHECK (available_micros >= 0), updated_at TEXT NOT NULL);
CREATE TABLE balance_history (available_micros INTEGER NOT NULL);
CREATE TRIGGER record_balance_change AFTER UPDATE ON user_balances BEGIN INSERT INTO balance_history (available_micros) VALUES (NEW.available_micros); END;
INSERT INTO withdrawals (id, pi_uid, destination_address, amount, currency, status, txid, pi_payment_id, idempotency_key, created_at, updated_at) VALUES ('existing-withdrawal', 'existing-real-user', 'existing-address', '1.0000000', 'PI', 'completed', 'existing-tx', 'existing-payment', 'existing-key', 'now', 'now');
INSERT INTO user_balances (pi_uid, available_micros, updated_at) VALUES ('existing-real-user', 100000000, 'now');
  `);
  const token = signedToken("existing-real-user");
  const destinationAddress = "GCNCQ6RRVEERQXWGKB3XMRK6VGJRIHGT5UTDAAU6QEU5NL2AHFOJDYLC";
  const snapshot = () => ({
    balances: db.sqlite.prepare("SELECT * FROM user_balances ORDER BY pi_uid").all(),
    withdrawals: db.sqlite.prepare("SELECT * FROM withdrawals ORDER BY id").all(),
  });
  const before = snapshot();
  const beforeChanges = db.changes();
  assert.equal(before.balances.length, 1);
  assert.equal(before.withdrawals.length, 1);

  const prepare = db.env.DB.prepare;
  const dbCalls = [];
  db.env.DB.prepare = (query) => {
    dbCalls.push(query);
    return prepare(query);
  };

  const bodies = [
    { amount: 3, destinationAddress, idempotencyKey: "sandbox-off-withdrawal" },
    { amount: 3, destinationAddress, idempotencyKey: "existing-key" },
    { amount: 100 },
    {},
  ];
  for (const body of bodies) {
    const result = await send(db.env, "POST", "/api/v1/withdrawals", { token, body });
    assert.equal(result.status, 503, JSON.stringify(result));
    assert.equal(result.data.error, "WITHDRAWALS_DISABLED");

    const after = snapshot();
    assert.equal(after.balances.length, before.balances.length);
    assert.equal(after.withdrawals.length, before.withdrawals.length);
    assert.deepEqual(after, before);
  }
  assert.deepEqual(dbCalls, [], "disabled withdrawals must not access the database");
  assert.equal(db.changes(), beforeChanges);
  assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM balance_history").get().n, 0);
  assert.deepEqual(calls, []);
});

test("with LUMINA_SANDBOX=false, /api/v1/system/status reports sandboxDemo false", async () => {
  const db = setup({ LUMINA_SANDBOX: "false" });
  const result = await send(db.env, "GET", "/api/v1/system/status");
  assert.equal(result.status, 200);
  assert.equal(result.data.sandboxDemo, false);
  assert.equal(result.data.withdrawalsEnabled, false);
  assert.equal(result.data.depositsEnabled, false);
  assert.equal(/demo withdrawals are active/i.test(result.data.depositNotice), false);
});

test("with LUMINA_SANDBOX=false, POST /api/v1/auth/sandbox-demo returns 404", async () => {
  const db = setup({ LUMINA_SANDBOX: "false" });
  const before = db.changes();
  for (const path of ["/api/v1/auth/sandbox-demo", "/v1/auth/sandbox-demo"]) {
    const result = await send(db.env, "POST", path, { body: {} });
    assert.equal(result.status, 404);
    assertNoSession(result);
  }
  assert.equal(db.changes(), before);
  assert.deepEqual(calls, []);
});
