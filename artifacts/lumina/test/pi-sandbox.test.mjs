import test from "node:test";
import assert from "node:assert/strict";
import { isPiSandbox, piInitOptions } from "../src/lib/piSandbox.ts";

function setEnv({ ancestors = [], referrer = "", hostname = "plu-lumina-app.pages.dev" } = {}) {
  globalThis.window = {
    location: {
      ancestorOrigins: ancestors,
      hostname,
    },
  };
  globalThis.document = { referrer };
}

test("ancestorOrigins containing sandbox.minepi.com initializes with sandbox true", () => {
  setEnv({ ancestors: ["https://sandbox.minepi.com"] });
  assert.equal(isPiSandbox(), true);
  const opts = piInitOptions();
  assert.deepEqual(opts, { version: "2.0", sandbox: true });
});

test("document.referrer from sandbox.minepi.com initializes with sandbox true", () => {
  setEnv({ referrer: "https://sandbox.minepi.com/app" });
  assert.equal(isPiSandbox(), true);
  assert.deepEqual(piInitOptions(), { version: "2.0", sandbox: true });
});

test("hostname sandbox.minepi.com initializes with sandbox true", () => {
  setEnv({ hostname: "sandbox.minepi.com" });
  assert.equal(isPiSandbox(), true);
  assert.deepEqual(piInitOptions(), { version: "2.0", sandbox: true });
});

test("production Pi Browser omits the sandbox key", () => {
  setEnv({ ancestors: ["https://app-cdn.minepi.com"], referrer: "https://minepi.com/", hostname: "plu-lumina-app.pages.dev" });
  assert.equal(isPiSandbox(), false);
  const opts = piInitOptions();
  assert.deepEqual(opts, { version: "2.0" });
  assert.equal("sandbox" in opts, false);
});
