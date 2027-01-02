import test, { after, mock } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import request from "supertest";

process.env["NODE_ENV"] = "test";
process.env["DATABASE_URL"] = "pglite://memory://";
process.env["LUMINA_JWT_SECRET"] = "payment-actions-owner-test-secret";
process.env["LOG_LEVEL"] = "silent";
delete process.env["PI_API_KEY"];

register("./soroban-mock-loader.mjs", import.meta.url);

const owners: Record<string, boolean> = {};
let vaultFails = false;
const fetchMock = mock.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = input instanceof Request ? input.url : String(input);
  const prefix = "https://api.minepi.com/v2/payments/";
  if (!url.startsWith(prefix) || (init?.method ?? "GET") !== "GET") {
    throw new Error("Unexpected request in payment actions test");
  }
  const id = url.slice(prefix.length);
  if (!owners[id]) return new Response("{}", { status: 404 });
  return Response.json({
    identifier: id,
    user_uid: "payment-owner",
    amount: 1,
    status: { transaction_verified: true },
    transaction: { txid: "payment-tx", verified: true },
  });
});
const vaultMock = mock.fn(async () => vaultFails
  ? { sorobanTxHash: null, error: "Vault unavailable" }
  : { sorobanTxHash: "soroban-success", error: null });
(globalThis as typeof globalThis & { __sorobanDepositMock?: typeof vaultMock }).__sorobanDepositMock = vaultMock;

const originalFetch = globalThis.fetch;
globalThis.fetch = fetchMock as typeof fetch;
const { default: app } = await import("../src/app.js");
const { signJwt } = await import("../src/lib/jwt.js");
const ownerToken = signJwt({ uid: "payment-owner", username: "owner" });
const otherToken = signJwt({ uid: "payment-other", username: "other" });

const cacheWrites: string[] = [];
const originalSet = Map.prototype.set;
Map.prototype.set = function (this: Map<unknown, unknown>, key: unknown, value: unknown) {
  if (typeof key === "string" && owners[key]) cacheWrites.push(key);
  return originalSet.call(this, key, value);
};

after(() => {
  globalThis.fetch = originalFetch;
  Map.prototype.set = originalSet;
});

let sequence = 0;
function payment(): string {
  const id = "action-payment-" + ++sequence;
  owners[id] = true;
  return id;
}

function post(action: "approve" | "complete", id: string, token?: string) {
  const req = request(app).post("/api/v1/payments/" + id + "/" + action);
  if (token) req.set("Authorization", "Bearer " + token);
  return req.send({ txid: "payment-tx" });
}

function reset(): void {
  fetchMock.mock.resetCalls();
  vaultMock.mock.resetCalls();
  cacheWrites.length = 0;
  vaultFails = false;
}

test("owner can approve and complete a payment", async () => {
  reset();
  const id = payment();
  const approved = await post("approve", id, ownerToken);
  assert.equal(approved.status, 200);
  assert.equal(approved.body.approved, true);

  const completed = await post("complete", id, ownerToken);
  assert.equal(completed.status, 200);
  assert.equal(completed.body.status, "confirmed");
  assert.equal(vaultMock.mock.callCount(), 1);
});

test("another user gets 403 without payment side effects", async () => {
  reset();
  const id = payment();
  for (const action of ["approve", "complete"] as const) {
    reset();
    const res = await post(action, id, otherToken);
    assert.equal(res.status, 403);
    assert.deepEqual(res.body, {
      error: "Forbidden: cannot access another user's payments",
      code: "FORBIDDEN",
    });
    // Only the read-only lookup needed to establish ownership may call Pi.
    assert.deepEqual(
      fetchMock.mock.calls.map((call) => [call.arguments[1]?.method ?? "GET", String(call.arguments[0])]),
      [["GET", "https://api.minepi.com/v2/payments/" + id]],
    );
    assert.equal(vaultMock.mock.callCount(), 0);
    assert.deepEqual(cacheWrites, []);
  }

  assert.equal((await post("complete", id, ownerToken)).status, 200);
  reset();
  const cached = await post("complete", id, otherToken);
  assert.equal(cached.status, 403);
  assert.equal(fetchMock.mock.callCount(), 0);
  assert.equal(vaultMock.mock.callCount(), 0);
  assert.deepEqual(cacheWrites, []);
});

test("unauthenticated payment actions get 401", async () => {
  reset();
  const id = payment();
  for (const action of ["approve", "complete"] as const) {
    for (const token of [undefined, "invalid-token"]) {
      const res = await post(action, id, token);
      assert.equal(res.status, 401);
      assert.deepEqual(res.body, {
        error: token ? "Invalid or expired token" : "Missing authorization token",
        code: "UNAUTHORIZED",
      });
    }
  }
  assert.equal(fetchMock.mock.callCount(), 0);
  assert.equal(vaultMock.mock.callCount(), 0);
  assert.deepEqual(cacheWrites, []);
});

test("failed vault call does not return confirmed", async () => {
  reset();
  const id = payment();
  vaultFails = true;
  const res = await post("complete", id, ownerToken);
  assert.equal(res.status, 502);
  assert.notEqual(res.body.status, "confirmed");
  assert.equal(res.body.code, "UPSTREAM_ERROR");
});
