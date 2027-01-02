// Browser tests: the app renders when browser storage is blocked before the first script runs.
// Run after building the app:
//   PORT=4173 BASE_PATH=/ NODE_ENV=production pnpm --filter @workspace/lumina run build
//   node artifacts/lumina/test/storage-blocked-browser.mjs
// Optional: LUMINA_BASE_URL to test an already running server, PLAYWRIGHT_MODULE to point at playwright.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";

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

const PORT = 0;
let BASE = process.env.LUMINA_BASE_URL;
const DIST = new URL("../dist/public/", import.meta.url).pathname;

let server = null;
async function startServer() {
  if (process.env.LUMINA_BASE_URL) return;
  if (!existsSync(DIST + "index.html")) throw new Error("Build the app first: " + DIST);
  const { createServer } = await import("node:http");
  const fs = await import("node:fs");
  const path = await import("node:path");
  const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json" };
  server = createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    let p = path.join(DIST, decodeURIComponent(url.pathname));
    if (!p.startsWith(DIST) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) p = path.join(DIST, "index.html");
    res.writeHead(200, { "content-type": types[path.extname(p)] || "application/octet-stream" });
    fs.createReadStream(p).pipe(res);
  });
  await new Promise((resolve) => server.listen(PORT, "127.0.0.1", resolve));
  BASE ||= "http://127.0.0.1:" + server.address().port;
}


const routes = ["/", "/shield", "/studio", "/portfolio", "/pro", "/support", "/terms", "/privacy", "/refund"];
let browser;
let failed = 0;
try {
  const chromium = await loadChromium();
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome" });

  async function check(path, mode = "blocked") {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    const pageErrors = [];
    const consoleErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    try {
      await page.addInitScript((mode) => {
        for (const kind of ["localStorage", "sessionStorage"]) {
          Object.defineProperty(window, kind, {
            configurable: true,
            get() {
              if (mode === "methods") {
                const denied = () => { throw new DOMException("Storage blocked for test", "SecurityError"); };
                return { getItem: denied, setItem: denied, removeItem: denied, clear: denied, key: denied, get length() { return denied(); } };
              }
              throw new DOMException("Storage blocked for test", "SecurityError");
            },
          });
        }
      }, mode);

      await page.route("**/*", (route) => {
        const url = new URL(route.request().url());
        if (url.pathname.startsWith("/api/")) {
          let data = {};
          if (url.pathname === "/api/features") data = { flags: {}, degraded: false, updatedAt: new Date().toISOString() };
          else if (url.pathname === "/api/billing/plans") data = { plans: [] };
          else if (url.pathname === "/api/support/items") data = { items: [] };
          return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(data) });
        }
        if (url.origin !== new URL(BASE).origin) {
          return route.fulfill({ status: 200, contentType: route.request().resourceType() === "script" ? "text/javascript" : "text/css", body: "" });
        }
        return route.continue();
      });

      await page.goto(BASE + path, { waitUntil: "load" });
      await page.locator("#root h1, #root h2").first().waitFor({ state: "visible", timeout: 10000 });
      await page.waitForTimeout(700);
      const text = (await page.locator("#root").innerText()).trim();
      assert.ok(text.length > 20, "page must render content");
      assert.equal(await page.getByRole("heading", { name: "Something went wrong" }).count(), 0, "error boundary must not be shown");
      assert.equal(await page.getByRole("heading", { name: "Page not found" }).count(), 0, "route must exist");
      assert.equal(await page.locator("[data-sign-out]").count(), 0, "blocked storage must not sign the user in");
      if (path === "/") {
        assert.equal(await page.getByRole("button", { name: "Sign in with Pi", exact: true }).isVisible(), true);
      }
      await page.evaluate(() => {
        window.dispatchEvent(new Event("focus"));
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await page.waitForTimeout(100);
      assert.deepEqual(pageErrors, [], "page errors");
      assert.deepEqual(consoleErrors, [], "console errors");
      console.log("ok - " + path + " (" + mode + ")");
    } catch (error) {
      failed++;
      console.error("not ok - " + path + " (" + mode + ")\n" + String(error?.stack || error));
      console.error(JSON.stringify({ pageErrors, consoleErrors }));
    } finally {
      await ctx.close();
    }
  }

  await startServer();
  for (const path of routes) await check(path);
  await check("/", "methods");
  await check("/shield", "methods");
  await check("/portfolio", "methods");
} finally {
  if (browser) await browser.close();
  if (server) await new Promise((resolve) => server.close(resolve));
}
const total = routes.length + 3;
console.log(JSON.stringify({ passed: total - failed, failed }));
process.exit(failed ? 1 : 0);
