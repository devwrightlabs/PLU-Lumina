import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";

process.env["NODE_ENV"] = "test";
process.env["DATABASE_URL"] = "pglite://memory://";
process.env["LUMINA_JWT_SECRET"] = "user-payments-owner-test-secret";
process.env["LOG_LEVEL"] = "silent";

const database = await import("@workspace/db");
await database.initDb();
const { usersTable, paymentsTable } = database;
const db = database.db;
const { default: app } = await import("../src/app.js");
const { signJwt } = await import("../src/lib/jwt.js");

const owner = "pi-owner/encoded";
const other = "pi-other";
const missing = "pi-missing";
const ownerToken = signJwt({ uid: owner, username: "owner" });
const otherToken = signJwt({ uid: other, username: "other" });
const missingToken = signJwt({ uid: missing, username: "missing" });
const originalFetch = globalThis.fetch;

before(async () => {
  globalThis.fetch = async () => {
    throw new Error("External requests are disabled in this test");
  };
  const [ownerUser, otherUser] = await db.insert(usersTable).values([
    { piUid: owner, username: "owner" },
    { piUid: other, username: "other" },
  ]).returning();
  assert.ok(ownerUser && otherUser);
  await db.insert(paymentsTable).values([
    { piPaymentId: "owner-payment", userId: ownerUser.id, amountPi: "1.0000000", status: "confirmed" },
    { piPaymentId: "other-payment", userId: otherUser.id, amountPi: "2.0000000", status: "confirmed" },
  ]);
});

after(() => {
  globalThis.fetch = originalFetch;
});

for (const prefix of ["/api", ""]) {
  const path = (uid: string) => prefix + "/v1/users/" + encodeURIComponent(uid) + "/payments";
  const mount = prefix || "root";

  test("owner gets 200 and only their own payments (" + mount + ")", async () => {
    const res = await request(app).get(path(owner)).set("Authorization", "Bearer " + ownerToken);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.payments.map((payment: { piPaymentId: string }) => payment.piPaymentId), ["owner-payment"]);

    const otherRes = await request(app).get(path(other)).set("Authorization", "Bearer " + otherToken);
    assert.equal(otherRes.status, 200);
    assert.deepEqual(otherRes.body.payments.map((payment: { piPaymentId: string }) => payment.piPaymentId), ["other-payment"]);
  });

  test("another user gets 403 (" + mount + ")", async () => {
    for (const uid of [other, missing]) {
      const res = await request(app).get(path(uid)).set("Authorization", "Bearer " + ownerToken);
      assert.equal(res.status, 403);
      assert.deepEqual(res.body, {
        error: "Forbidden: cannot access another user's payments",
        code: "FORBIDDEN",
      });
    }
  });

  test("unauthenticated or invalid requests get 401 (" + mount + ")", async () => {
    const absent = await request(app).get(path(owner));
    assert.equal(absent.status, 401);
    assert.equal(absent.body.code, "UNAUTHORIZED");

    const invalid = await request(app).get(path(owner)).set("Authorization", "Bearer invalid-token");
    assert.equal(invalid.status, 401);
    assert.equal(invalid.body.code, "UNAUTHORIZED");
  });

  test("owner without a stored user record gets 404 (" + mount + ")", async () => {
    const res = await request(app).get(path(missing)).set("Authorization", "Bearer " + missingToken);
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: "User not found" });
  });
}
