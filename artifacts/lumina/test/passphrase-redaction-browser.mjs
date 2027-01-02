// Browser tests for passphrase and recovery phrase redaction through all three logging paths.
//   node artifacts/lumina/test/passphrase-redaction-browser.mjs
import assert from "node:assert/strict";
import fs, { existsSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { phraseCases, normalMessages } from "./passphrase-fixtures.mjs";

async function loadChromium() {
  // An absolute PLAYWRIGHT_MODULE path (as CI sets) must be a file:// URL for import().
  const fromEnv = process.env.PLAYWRIGHT_MODULE;
  const candidates = [fromEnv && fromEnv.startsWith("/") ? pathToFileURL(fromEnv).href : fromEnv, "playwright", "playwright-core"].filter(Boolean);
  const failures = [];
  for (const c of candidates) {
    try {
      const mod = await import(c);
      const chromium = mod.chromium ?? mod.default?.chromium;
      if (typeof chromium?.launch === "function") return chromium;
      failures.push(c + ": module does not export a usable Playwright chromium");
    } catch (err) {
      failures.push(c + ": " + (err?.message || String(err)));
    }
  }
  for (const p of [
    "/usr/local/lib/pnpm/5/.pnpm/playwright@1.63.0-alpha-2026-08-31/node_modules/playwright/index.js",
  ]) {
    if (existsSync(p)) {
      try {
        const mod = createRequire(p)(p);
        const chromium = mod?.chromium ?? mod?.default?.chromium;
        if (typeof chromium?.launch === "function") return chromium;
        failures.push(p + ": module does not export a usable Playwright chromium");
      } catch (err) {
        failures.push(p + ": " + (err?.message || String(err)));
      }
    }
  }
  throw new Error("Playwright chromium is not available. Set PLAYWRIGHT_MODULE to a Playwright module that exports chromium (named or default).\n" + failures.join("\n"));
}


const root = fileURLToPath(new URL("../../../", import.meta.url));
const esbuildDirs = [
  ...fs.readdirSync(root + "node_modules/.pnpm").filter((name) => name.startsWith("esbuild@")).map((name) => root + "node_modules/.pnpm/" + name + "/node_modules/esbuild/package.json"),
];
const findEsbuild = () => {
  for (const p of esbuildDirs) if (existsSync(p)) return createRequire(p)("esbuild");
  throw new Error("esbuild is not installed");
};

const fakeApp = `
import React, { useState } from "react";
import { useLuminaStore } from "./lib/store";
import { StoreHydrator } from "./components/StoreHydrator";
import { safeErrorSummary } from "./lib/safeErrorLog";

export default function FakeApp() {
  const [key, setKey] = useState(0);
  window.__hydrate = (message, sync) => {
    useLuminaStore.persist.rehydrate = () => {
      if (sync) throw new Error(message);
      return Promise.reject(new Error(message));
    };
    setKey((k) => k + 1);
  };
  window.__summary = (message) => safeErrorSummary(new Error(message));
  return React.createElement("div", null,
    React.createElement("p", null, "Harness ready"),
    key > 0 ? React.createElement(StoreHydrator, { key }) : null);
}
`;

const esbuild = findEsbuild();
const result = await esbuild.build({
  entryPoints: [root + "artifacts/lumina/src/main.tsx"],
  bundle: true,
  write: false,
  format: "esm",
  platform: "browser",
  jsx: "automatic",
  loader: { ".css": "empty" },
  define: { "import.meta.env.BASE_URL": '"/"', "process.env.NODE_ENV": '"production"' },
  plugins: [{
    name: "harness",
    setup(build) {
      build.onResolve({ filter: /^\.\/App$/ }, () => ({ path: "fake-app", namespace: "fake-app" }));
      build.onLoad({ filter: /.*/, namespace: "fake-app" }, () => ({
        contents: fakeApp,
        loader: "jsx",
        resolveDir: root + "artifacts/lumina/src",
      }));
    },
  }],
});

const server = http.createServer((req, res) => {
  if (req.url === "/app.js") {
    res.writeHead(200, { "content-type": "text/javascript" });
    res.end(result.outputFiles[0].text);
  } else if (req.url === "/favicon.ico") {
    res.writeHead(204);
    res.end();
  } else {
    res.writeHead(200, { "content-type": "text/html" });
    res.end('<!doctype html><html><body><div id="root"></div><script type="module" src="/app.js"><\/script></body></html>');
  }
});

let browser;
let passed = 0;
let failed = 0;
try {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  const chromium = await loadChromium();
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome" });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await ctx.addInitScript(() => {
    window.__logs = [];
    for (const method of ["error", "warn", "log", "info", "debug"]) {
      const original = console[method].bind(console);
      console[method] = (...args) => {
        window.__logs.push({
          method,
          rawError: args.some((arg) => arg instanceof Error),
          text: args.map((arg) => arg instanceof Error ? arg.name + ": " + arg.message : typeof arg === "string" ? arg : JSON.stringify(arg)).join(" "),
        });
        original(...args);
      };
    }
  });
  const page = await ctx.newPage();
  let consoleLogs = [];
  let pageErrors = [];
  page.on("console", (m) => consoleLogs.push({ type: m.type(), text: m.text() }));
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await page.goto(base, { waitUntil: "load" });
  await page.getByText("Harness ready").waitFor();

  for (const c of phraseCases) {
    for (const path of ["StoreHydrator", "window error", "unhandled rejection"]) {
      const name = path + " redacts " + c.name;
      try {
        await page.evaluate(() => { window.__logs = []; });
        consoleLogs = [];
        pageErrors = [];
        const message = "Failure: " + c.input + c.suffix;
        await page.evaluate(({ path, message, sync }) => {
          if (path === "StoreHydrator") window.__hydrate(message, sync);
          else if (path === "window error") setTimeout(() => { throw new Error(message); }, 0);
          else Promise.reject(new Error(message));
        }, { path, message, sync: phraseCases.indexOf(c) % 2 === 1 });
        await page.waitForFunction(() => window.__logs.length > 0, null, { timeout: 5000 });
        await page.waitForTimeout(30);
        const logs = await page.evaluate(() => window.__logs);
        const summary = await page.evaluate((m) => window.__summary(m), message);
        assert.equal(logs.length, 1, JSON.stringify(logs));
        assert.equal(consoleLogs.filter((l) => l.type === "error").length, 1, JSON.stringify(consoleLogs));
        assert.deepEqual(pageErrors, []);
        assert.equal(logs[0].rawError, false);
        const all = JSON.stringify({ logs, consoleLogs, pageErrors, summary });
        assert.ok(logs[0].text.includes("[REDACTED]"), all);
        assert.ok(summary.message.includes("[REDACTED]"), all);
        const parts = c.secret.split(" ");
        const fragments = parts.length === 1 ? parts : parts.slice(1).map((w, i) => parts[i] + " " + w);
        for (const f of [c.secret, ...fragments]) assert.equal(all.includes(f), false, "leaked " + f + ": " + all);
        passed++;
        console.log("ok - " + name);
      } catch (error) {
        failed++;
        console.error("not ok - " + name + "\n" + String(error?.stack || error));
      }
    }
  }
  for (const message of normalMessages) {
    try {
      const summary = await page.evaluate((m) => window.__summary(m), message);
      assert.equal(summary.message, message);
      passed++;
    } catch (error) {
      failed++;
      console.error("not ok - normal message\n" + String(error?.stack || error));
    }
  }
  console.log("ok - normal messages remain unchanged");
} finally {
  if (browser) await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
console.log(JSON.stringify({ passed, failed }));
process.exit(failed ? 1 : 0);
