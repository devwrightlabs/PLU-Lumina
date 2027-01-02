import test from "node:test";
import assert from "node:assert/strict";
import request from "supertest";

process.env["NODE_ENV"] = "test";
process.env["DATABASE_URL"] = "pglite://memory://";
process.env["LUMINA_JWT_SECRET"] = "payment-actions-owner-test-secret";
process.env["LOG_LEVEL"] = "silent";

const { default: app } = await import("../src/app.js");
const { signJwt } = await import("../src/lib/jwt.js");
const token = signJwt({ uid: "payment-owner", username: "owner" });

for (const prefix of ["/api", ""]) {
  for (const action of ["approve", "complete"] as const) {
    test("removed " + action + " returns 410 (" + (prefix || "root") + ")", async () => {
      const res = await request(app)
        .post(prefix + "/v1/payments/pay-1/" + action)
        .set("Authorization", "Bearer " + token)
        .send({ txid: "payment-tx" });
      assert.equal(res.status, 410);
      assert.deepEqual(res.body, { error: "Gone", code: "CUSTODY_REMOVED" });
    });
  }
}
