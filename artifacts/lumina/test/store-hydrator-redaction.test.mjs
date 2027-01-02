import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { format } from "node:util";

const root = fileURLToPath(new URL("../../../", import.meta.url));

function esbuild() {
  const version = fs.readdirSync(root + "node_modules/.pnpm").find((x) => x.startsWith("esbuild@"));
  assert.ok(version, "esbuild must be installed");
  return createRequire(root + "node_modules/.pnpm/" + version + "/node_modules/esbuild/package.json")("esbuild");
}

async function loadHydrator(rejection) {
  const result = await esbuild().build({
    entryPoints: [root + "artifacts/lumina/src/components/StoreHydrator.tsx"],
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
    jsx: "automatic",
    define: { "import.meta.env.BASE_URL": '"/"' },
    plugins: [{
      name: "mocks",
      setup(build) {
        build.onResolve({ filter: /^react$/ }, () => ({ path: "react", namespace: "mock" }));
        build.onResolve({ filter: /lib\/store$/ }, () => ({ path: "store", namespace: "mock" }));
        build.onResolve({ filter: /sessionSync$/ }, () => ({ path: "sync", namespace: "mock" }));
        build.onResolve({ filter: /portfolioChange$/ }, () => ({ path: "portfolio", namespace: "mock" }));
        build.onResolve({ filter: /pendingSignOut$/ }, () => ({ path: "pending", namespace: "mock" }));
        build.onLoad({ filter: /.*/, namespace: "mock" }, (args) => {
          const modules = {
            react: "exports.useEffect = (fn) => { fn(); };",
            store: "exports.useLuminaStore = { persist: { rehydrate() { return Promise.reject(globalThis.__rehydrateError); } }, getState() { return { piSession: { status: 'idle' }, applyRemoteSignOut() {} }; } };",
            sync: "exports.installSessionSync = () => () => {};",
            portfolio: "exports.portfolioLoadGate = { invalidate() {} };",
            pending: "exports.flushPendingSignOut = () => 'none'; exports.installPendingSignOutFlush = () => {}; exports.onBroadcastSignOut = () => () => {}; exports.broadcastSignsOutSession = () => false;",
          };
          return { contents: modules[args.path], loader: "js" };
        });
      },
    }],
  });
  const module = { exports: {} };
  globalThis.__rehydrateError = rejection;
  new Function("module", "exports", "require", result.outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
  return module.exports.StoreHydrator;
}

test("StoreHydrator logs a failed session restore once, redacted", async () => {
  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlIn0.c2lnbmF0dXJl";
  const address = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
  const Hydrator = await loadHydrator(new Error("restore failed jwt=" + jwt + " wallet " + address));
  const calls = [];
  const original = { error: console.error, warn: console.warn };
  console.error = (...args) => calls.push(args);
  console.warn = (...args) => calls.push(args);
  try {
    Hydrator();
    await new Promise((resolve) => setTimeout(resolve, 20));
  } finally {
    console.error = original.error;
    console.warn = original.warn;
  }
  assert.equal(calls.length, 1, "expected one log: " + format(...calls.flat()));
  const text = calls.map((args) => format(...args)).join("\n");
  assert.match(text, /\[REDACTED\]/);
  for (const secret of [jwt, address]) assert.equal(text.includes(secret), false, "leaked " + secret);
  assert.equal(calls[0].some((arg) => arg instanceof Error), false, "raw error object logged");
});
