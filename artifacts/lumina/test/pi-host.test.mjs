import test from "node:test";
import assert from "node:assert/strict";
import { isPiHostedEnvironment } from "../src/lib/piHost.ts";
import { piInitOptions } from "../src/lib/piSandbox.ts";

function setEnv({ ua = "", ancestors = [], referrer = "", hostname = "plu-lumina-app.pages.dev", hash = "" } = {}) {
  Object.defineProperty(globalThis, "navigator", { value: { userAgent: ua }, configurable: true });
  globalThis.window = { location: { ancestorOrigins: ancestors, hostname, hash } };
  globalThis.document = { referrer };
}

test("a plain desktop or mobile browser is not a Pi host", () => {
  setEnv({ ua: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/150.0 Safari/537.36" });
  assert.equal(isPiHostedEnvironment(), false);
  setEnv({ ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1" });
  assert.equal(isPiHostedEnvironment(), false);
});

test("the Pi Browser user agent is a Pi host", () => {
  setEnv({ ua: "Mozilla/5.0 (Linux; Android 15; SM-A166P; wv) AppleWebKit/537.36 Chrome/150.0 Mobile Safari/537.36 PiBrowser/1.17.1" });
  assert.equal(isPiHostedEnvironment(), true);
  setEnv({ ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 15_6 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 PiBrowser/1.7.0" });
  assert.equal(isPiHostedEnvironment(), true);
});

test("the Pi sandbox is a Pi host, and sandbox init rules are unchanged", () => {
  setEnv({ ancestors: ["https://sandbox.minepi.com"] });
  assert.equal(isPiHostedEnvironment(), true);
  assert.deepEqual(piInitOptions(), { version: "2.0", sandbox: true });
  setEnv({ referrer: "https://sandbox.minepi.com/" });
  assert.equal(isPiHostedEnvironment(), true);
});

test("Pi hosts in the referrer or ancestor origins count", () => {
  setEnv({ referrer: "https://app-cdn.minepi.com/" });
  assert.equal(isPiHostedEnvironment(), true);
  setEnv({ ancestors: ["https://plu-lumina.pinet.com"] });
  assert.equal(isPiHostedEnvironment(), true);
  setEnv({ referrer: "https://notminepi.com.example.org/" });
  assert.equal(isPiHostedEnvironment(), false);
});

test("the PiNet host hint in the URL hash counts", () => {
  const behaviors = encodeURIComponent(JSON.stringify({ platform: { hostApp: "pi-node" } }));
  setEnv({ hash: "#behaviors=" + behaviors });
  assert.equal(isPiHostedEnvironment(), true);
  setEnv({ hash: "#behaviors=not-json" });
  assert.equal(isPiHostedEnvironment(), false);
});

test("outside the sandbox, Pi.init still omits the sandbox key", () => {
  setEnv({ ua: "Mozilla/5.0 PiBrowser/1.17.1" });
  assert.deepEqual(piInitOptions(), { version: "2.0" });
});
