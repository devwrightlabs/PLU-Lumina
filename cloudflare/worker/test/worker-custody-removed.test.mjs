import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createHmac } from "node:crypto";
import worker from "../dist/index.js";

const SECRET = "test-lumina-jwt-secret-32-characters";

function signedToken(uid) {
  const enc = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const input = enc({ alg: "HS256", typ: "JWT" }) + "." + enc({ uid, username: uid, iss: "lumina", iat: now, exp: now + 3600 });
  return input + "." + createHmac("sha256", SECRET).update(input).digest("base64url");
}

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("CREATE TABLE users (id TEXT PRIMARY KEY, pi_uid TEXT UNIQUE, username TEXT NOT NULL, wallet_address TEXT, is_verified INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);");
  const queries = [];
  const adapter = {
    prepare(query) {
      queries.push(query);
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
  };
  return { sqlite, queries, env: { DB: adapter, LUMINA_JWT_SECRET: SECRET, LUMINA_SANDBOX: "false", PI_DEPOSITS_ENABLED: "false" } };
}

async function send(env, method, path, token) {
  const headers = new Headers();
  if (token) headers.set("authorization", "Bearer " + token);
  const res = await worker.fetch(new Request("http://localhost" + path, { method, headers }), env, {});
  const data = await res.json();
  return { status: res.status, data };
}

const paths = [
  ["POST", "/payments/pay-1/approve"],
  ["POST", "/payments/pay-1/complete"],
  ["GET", "/users/existing-real-user/balance"],
  ["GET", "/users/existing-real-user/payments"],
  ["GET", "/withdrawals"],
  ["POST", "/withdrawals"],
];

test("removed custody paths return 410 Gone with and without /api", async () => {
  const db = setup();
  const token = signedToken("existing-real-user");
  for (const prefix of ["/api/v1", "/v1"]) {
    for (const [method, suffix] of paths) {
      for (const auth of [undefined, token]) {
        const result = await send(db.env, method, prefix + suffix, auth);
        assert.equal(result.status, 410, method + " " + prefix + suffix + " " + JSON.stringify(result));
        assert.deepEqual(result.data, { error: "Gone", code: "CUSTODY_REMOVED" });
      }
    }
  }
  assert.deepEqual(db.queries, [], "removed custody paths must not touch the database");
});

test("system status no longer reports deposits or withdrawals", async () => {
  const db = setup();
  for (const path of ["/api/v1/system/status", "/v1/system/status"]) {
    const result = await send(db.env, "GET", path);
    assert.equal(result.status, 200);
    assert.equal(result.data.ok, true);
    assert.equal("depositsEnabled" in result.data, false);
    assert.equal("withdrawalsEnabled" in result.data, false);
    assert.equal("depositNotice" in result.data, false);
  }
});
