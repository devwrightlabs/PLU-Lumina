import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { format } from "node:util";
import { installBrowserErrorLogging, redactSecrets, safeErrorSummary } from "../src/lib/safeErrorLog.ts";
import { phraseCases, normalMessages } from "./passphrase-fixtures.mjs";
import { pageErrorMessage } from "../src/lib/pageErrors.ts";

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
            store: "exports.useLuminaStore = { persist: { rehydrate() { return globalThis.__sync ? (() => { throw globalThis.__rehydrateError; })() : Promise.reject(globalThis.__rehydrateError); } }, getState() { return { piSession: { status: 'idle' }, applyRemoteSignOut() {} }; } };",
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


const Hydrator = await loadHydrator(new Error("initial"));
const target = new EventTarget();
installBrowserErrorLogging(target);

async function capture(fn) {
  const calls = [];
  const original = { error: console.error, warn: console.warn, log: console.log };
  console.error = (...args) => calls.push(args);
  console.warn = (...args) => calls.push(args);
  console.log = (...args) => calls.push(args);
  try {
    await fn();
    await new Promise((resolve) => setImmediate(resolve));
  } finally {
    Object.assign(console, original);
  }
  return calls;
}

function check(calls, c) {
  assert.equal(calls.length, 1, calls.map((a) => format(...a)).join("\n"));
  const text = format(...calls[0]);
  assert.ok(text.includes(REDACTED), text);
  assert.equal(text.includes(c.secret), false, text);
  for (const part of fragments(c)) assert.equal(text.includes(part), false, text);
  assert.equal(calls[0].some((a) => a instanceof Error), false);
  if (c.name.startsWith("standalone") || c.name.toLowerCase().startsWith("recovery")) assert.match(text, /done/);
  else assert.match(text, /\[REDACTED\]/);
}
const REDACTED = "[REDACTED]";
function fragments(c) {
  const parts = c.secret.split(" ");
  if (parts.length === 1) return [c.secret];
  return parts.slice(1).map((w, i) => parts[i] + " " + w);
}

for (const c of phraseCases) {
  const message = "Failure: " + c.input + c.suffix;
  test("StoreHydrator redacts " + c.name, async () => {
    for (const sync of [false, true]) {
      globalThis.__sync = sync;
      globalThis.__rehydrateError = new Error(message);
      check(await capture(() => Hydrator()), c);
    }
    globalThis.__sync = false;
  });
  test("window error redacts " + c.name, async () => {
    check(await capture(() => {
      target.dispatchEvent(Object.assign(new Event("error", { cancelable: true }), { error: new Error(message), message }));
    }), c);
    check(await capture(() => {
      target.dispatchEvent(Object.assign(new Event("error", { cancelable: true }), { message }));
    }), c);
  });
  test("unhandled rejection redacts " + c.name, async () => {
    check(await capture(() => {
      target.dispatchEvent(Object.assign(new Event("unhandledrejection", { cancelable: true }), { reason: new Error(message) }));
    }), c);
    check(await capture(() => {
      target.dispatchEvent(Object.assign(new Event("unhandledrejection", { cancelable: true }), { reason: message }));
    }), c);
  });
  test("safeErrorSummary redacts " + c.name, () => {
    for (const value of [message, new Error(message)]) {
      const summary = safeErrorSummary(value);
      assert.ok(summary.message.includes(REDACTED), summary.message);
      for (const part of fragments(c)) assert.equal(summary.message.includes(part), false, summary.message);
    }
  });
}

test("redaction keeps normal messages and the fixed page messages", () => {
  for (const message of normalMessages) {
    assert.equal(redactSecrets(message), message);
    assert.equal(safeErrorSummary(new Error(message)).message, message);
  }
  const source = fs.readFileSync(root + "artifacts/lumina/src/lib/pageErrors.ts", "utf8");
  const codes = [...source.matchAll(/^\s{2}([A-Z][A-Z0-9_]+):/gm)].map((m) => m[1]);
  assert.ok(codes.length > 10);
  for (const code of codes) {
    const message = pageErrorMessage(code);
    assert.equal(redactSecrets(message), message, code);
  }
  const eleven = "abandon ability able about above absent absorb abstract absurd abuse access";
  assert.equal(redactSecrets(eleven), eleven);
});

test("page and Pi sign-in logs use the shared safeErrorSummary", () => {
  for (const file of ["src/lib/usePiSDK.ts", "src/pages/intel.tsx", "src/pages/studio.tsx", "src/pages/pro.tsx", "src/pages/support.tsx", "src/pages/admin-features.tsx"]) {
    const source = fs.readFileSync(root + "artifacts/lumina/" + file, "utf8");
    assert.match(source, /import \{[^}]*\bsafeErrorSummary\b[^}]*\} from "[^"]*safeErrorLog"/, file);
    const calls = [...source.matchAll(/console\.(?:error|warn)\([^\n]*/g)].map((m) => m[0]);
    assert.ok(calls.length > 0, file);
    for (const call of calls) assert.match(call, /safeErrorSummary\(/, file + ": " + call);
  }
});
