
import test from "node:test";
import assert from "node:assert/strict";
import worker from "../dist/index.js";

async function contractKit(body) {
  const response = await worker.fetch(new Request("https://plu-lumina.devwrightlabs.workers.dev/api/studio/contract-kit", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }), {});
  const json = await response.json();
  return { status: response.status, json };
}

test("contract-kit with lockupDays 30 generates a 30-day relative lock", async () => {
  const { status, json } = await contractKit({ network: "testnet", lockupDays: 30 });
  assert.equal(status, 200, JSON.stringify(json));
  const src = json.files["src/lib.rs"];
  assert.match(src, /lockup_days=30/);
  assert.match(src, /\(30u64\)\.checked_mul\(86400\)/);
  assert.match(src, /env\.ledger\(\)\.timestamp\(\)\.checked_add\(lock_secs\)/);
  assert.match(json.files["src/test.rs"], /claim_before_unlock_fails/);
  assert.match(json.files["src/test.rs"], /claim_after_unlock_succeeds/);
  assert.match(json.files["src/test.rs"], /reinitialize_fails/);
});

test("contract-kit rejects a missing lockupDays", async () => {
  const { status, json } = await contractKit({ network: "testnet" });
  assert.equal(status, 400);
  assert.match(json.error, /lockupDays is required/);
});

test("contract-kit rejects an invalid lockupDays", async () => {
  for (const lockupDays of [0, 3651, 1.5, "nope", -3]) {
    const { status } = await contractKit({ network: "testnet", lockupDays });
    assert.equal(status, 400, String(lockupDays));
  }
});
