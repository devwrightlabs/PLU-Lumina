import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import worker from "../dist/index.js";

const USERS_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  pi_uid TEXT UNIQUE,
  username TEXT NOT NULL UNIQUE,
  wallet_address TEXT,
  is_verified INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`;

function createD1Adapter() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(USERS_SQL);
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
  };
}

function makeEnv(overrides = {}) {
  return {
    DB: createD1Adapter(),
    LUMINA_JWT_SECRET: "test-lumina-jwt-secret-32-characters",
    PI_API_URL: "http://127.0.0.1:9",
    ...overrides,
  };
}

function post(path, body) {
  return new Request("https://plu-lumina.devwrightlabs.workers.dev" + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("valid accessToken is verified by GET /v2/me and spoofed client identity is ignored", async () => {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    calls.push({ url, method: init?.method ?? "GET", auth: headers.get("authorization") });
    if (url.endsWith("/v2/me")) {
      return new Response(JSON.stringify({ uid: "pi-uid", username: "pi_user", email: "nope@example.com" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response("unexpected", { status: 500 });
  };
  try {
    const res = await worker.fetch(
      post("/api/v1/auth/pi", { accessToken: "good-token", uid: "spoof-uid", username: "spoof_user" }),
      makeEnv(),
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.uid, "pi-uid");
    assert.equal(body.username, "pi_user");
    assert.equal(typeof body.jwt, "string");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, "GET");
    assert.equal(calls[0].url, "http://127.0.0.1:9/v2/me");
    assert.equal(calls[0].auth, "Bearer good-token");
    assert.equal(calls[0].url.includes("piappengine.com"), false);
  } finally {
    globalThis.fetch = original;
  }
});

test("App Studio alias /api/pi/auth/v1/login uses the same /v2/me verification", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (input) => {
    if (String(input).endsWith("/v2/me")) {
      return new Response(JSON.stringify({ uid: "alias-uid", username: "alias_user" }), { status: 200 });
    }
    return new Response("unexpected", { status: 500 });
  };
  try {
    const res = await worker.fetch(post("/api/pi/auth/v1/login", { accessToken: "alias-token" }), makeEnv());
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.uid, "alias-uid");
    assert.equal(body.username, "alias_user");
  } finally {
    globalThis.fetch = original;
  }
});

test("non-OK /v2/me fails closed with 401", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response("nope", { status: 401 });
  try {
    const res = await worker.fetch(post("/api/v1/auth/pi", { accessToken: "bad-token" }), makeEnv());
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(JSON.stringify(body).includes("bad-token"), false);
  } finally {
    globalThis.fetch = original;
  }
});

test("missing uid or username from /v2/me fails closed with 401", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ username: "only" }), { status: 200 });
  try {
    const res = await worker.fetch(post("/api/v1/auth/pi", { accessToken: "partial" }), makeEnv());
    assert.equal(res.status, 401);
  } finally {
    globalThis.fetch = original;
  }
});

test("missing or empty accessToken returns 400", async () => {
  const missing = await worker.fetch(post("/api/v1/auth/pi", {}), makeEnv());
  assert.equal(missing.status, 400);
  const empty = await worker.fetch(post("/api/v1/auth/pi", { accessToken: "   " }), makeEnv());
  assert.equal(empty.status, 400);
});
