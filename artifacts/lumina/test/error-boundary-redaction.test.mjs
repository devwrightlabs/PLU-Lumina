import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { format } from "node:util";
import { logSafeError, safeErrorSummary } from "../src/lib/safeErrorLog.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));

async function loadBoundary() {
  const version = fs.readdirSync(root + "node_modules/.pnpm").find((x) => x.startsWith("esbuild@"));
  assert.ok(version, "esbuild must be installed");
  const esbuild = createRequire(root + "node_modules/.pnpm/" + version + "/node_modules/esbuild/package.json")("esbuild");
  const result = await esbuild.build({
    entryPoints: [root + "artifacts/lumina/src/components/AppErrorBoundary.tsx"],
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
    jsx: "automatic",
    define: { "import.meta.env.BASE_URL": '"/"' },
  });
  const module = { exports: {} };
  new Function("module", "exports", "require", result.outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
  return module.exports.AppErrorBoundary;
}

test("Error logging writes only a redacted summary and component names", async () => {
  const Boundary = await loadBoundary();
  const bearer = "fake-bearer-secret";
  const access = "fake-access-secret";
  const hex = "0123456789abcdef0123456789abcdef";
  const base64 = "ZmFrZS1iYXNlNjQtc2VjcmV0LWRhdGE=";
  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlIn0.signature";
  const error = new TypeError(
    `Failed to load data: Bearer ${bearer}; {"accessToken":"${access}"}; ${hex}; ${base64}; ${jwt}`,
  );
  Object.assign(error, { extra: "raw-error-property" });

  const calls = [];
  const original = console.error;
  console.error = (...args) => calls.push(args);
  try {
    const boundary = new Boundary({ children: null });
    assert.equal(boundary.componentDidCatch, undefined, "AppErrorBoundary itself must not log");
    logSafeError(error, "\n    at Portfolio token=fake-stack-secret (app.js:1:2)\n    at App (app.js:3:4)");
  } finally {
    console.error = original;
  }

  assert.equal(calls.length, 1);
  const output = format(...calls[0]);
  for (const secret of [bearer, access, hex, base64, jwt, "fake-stack-secret", "raw-error-property"]) {
    assert.equal(output.includes(secret), false, "leaked " + secret);
  }
  assert.equal(calls[0][1] instanceof Error, false);
  assert.deepEqual(Object.keys(calls[0][1]).sort(), ["componentStack", "message", "name"]);
  assert.equal(calls[0][1].name, "TypeError");
  assert.match(calls[0][1].message, /Failed to load data/);
  assert.match(calls[0][1].message, /\[REDACTED\]/);
  assert.equal(calls[0][1].componentStack, "at Portfolio\nat App");
});

test("redaction covers URL and query secrets and thrown values", () => {
  const summary = safeErrorSummary(
    "Request https://user:pass@example.com/x?access_token=abc&mode=1 luminaJwt=short",
    "",
  );
  for (const secret of ["user:pass", "abc", "short"]) assert.equal(summary.message.includes(secret), false);
  assert.equal(safeErrorSummary({ token: "hidden" }).message, "Non-error value thrown");
  assert.equal(safeErrorSummary(new Error("Cannot read properties of undefined")).message, "Cannot read properties of undefined");
});
