// Runs the real main.tsx root with a failing app to verify that every caught error is logged once.
//   node artifacts/lumina/test/error-logging-browser.mjs
import assert from "node:assert/strict";
import fs, { existsSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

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

const bearer = "abc.def.ghi";
const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlIn0.c2lnbmF0dXJl";

async function bundle(esbuild, nested) {
  const fakeApp = `
import React, { Component } from "react";

function Broken() {
  throw new Error(${JSON.stringify("Failure Bearer " + bearer + " token data " + jwt)});
}

class NestedSilentBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed ? React.createElement("p", null, "Nested fallback") : this.props.children;
  }
}

export default function FakeApp() {
  return ${nested ? 'React.createElement(NestedSilentBoundary, null, React.createElement(Broken))' : 'React.createElement(Broken)'};
}
`;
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
      name: "failing-app",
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
  return result.outputFiles[0].text;
}

const esbuild = findEsbuild();
const bundles = { nested: await bundle(esbuild, true), app: await bundle(esbuild, false) };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/app.js") {
    res.writeHead(200, { "content-type": "text/javascript" });
    res.end(bundles[url.searchParams.get("case")] || "");
  } else if (url.pathname === "/favicon.ico") {
    res.writeHead(204);
    res.end();
  } else {
    const kind = url.pathname === "/nested" ? "nested" : "app";
    res.writeHead(200, { "content-type": "text/html" });
    res.end('<!doctype html><html><body><div id="root"></div><script type="module" src="/app.js?case=' + kind + '"></script></body></html>');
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
  for (const [kind, fallback] of [["nested", "Nested fallback"], ["app", "Something went wrong"]]) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    try {
      const page = await ctx.newPage();
      const errors = [];
      const pageErrors = [];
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
        window.addEventListener("error", (event) => window.__logs.push({ method: "window-error", text: event.message }));
      });
      page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
      page.on("pageerror", (e) => pageErrors.push(e.message));
      await page.goto(base + "/" + kind, { waitUntil: "load" });
      await page.getByText(fallback, { exact: true }).waitFor();
      await page.waitForTimeout(200);
      const logs = await page.evaluate(() => window.__logs);
      const errorLogs = logs.filter((log) => log.method === "error");
      assert.equal(errorLogs.length, 1, "expected exactly one logged error: " + JSON.stringify(logs));
      assert.equal(errors.length, 1, JSON.stringify(errors));
      assert.deepEqual(pageErrors, []);
      assert.match(errorLogs[0].text, /PLU-Lumina could not display this page/);
      assert.match(errorLogs[0].text, /Failure Bearer \[REDACTED\]/);
      const all = JSON.stringify({ logs, errors, pageErrors });
      for (const secret of [bearer, jwt, ...jwt.split(".")]) {
        assert.equal(all.includes(secret), false, "console leaked " + secret);
      }
      assert.equal(logs.some((log) => log.rawError), false, "raw error object was logged");
      passed++;
      console.log("ok - " + kind + " boundary logs one redacted error");
    } catch (error) {
      failed++;
      console.error("not ok - " + kind + "\n" + String(error?.stack || error));
    } finally {
      await ctx.close();
    }
  }
} finally {
  if (browser) await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
console.log(JSON.stringify({ passed, failed }));
process.exit(failed ? 1 : 0);
