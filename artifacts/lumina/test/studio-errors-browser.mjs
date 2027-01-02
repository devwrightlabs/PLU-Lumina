// Verify fixed, accessible error messages and Studio retries.
// Run after building the app: node artifacts/lumina/test/studio-errors-browser.mjs
// Optional: LUMINA_BASE_URL, PLAYWRIGHT_MODULE, CHROME_PATH, LUMINA_SCREENSHOT_PATH.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);

async function loadChromium() {
  const fromEnv = process.env.PLAYWRIGHT_MODULE;
  const candidates = [fromEnv && path.isAbsolute(fromEnv) ? pathToFileURL(fromEnv).href : fromEnv, "playwright", "playwright-core"].filter(Boolean);
  for (const candidate of candidates) {
    const attempts = [
      () => import(candidate),
      () => import(pathToFileURL(require.resolve(candidate)).href),
    ];
    for (const attempt of attempts) {
      try {
        const mod = await attempt();
        const chromium = mod.chromium ?? mod.default?.chromium;
        if (chromium) return chromium;
      } catch {}
    }
  }
  for (const fallback of [
    "/usr/local/lib/pnpm/5/.pnpm/playwright@1.63.0-alpha-2026-08-31/node_modules/playwright/index.js",
    "/usr/local/lib/pnpm/5/.pnpm/playwright-core@1.59.1/node_modules/playwright-core/index.js",
  ]) {
    if (!existsSync(fallback)) continue;
    const mod = await import(pathToFileURL(fallback).href);
    const chromium = mod.chromium ?? mod.default?.chromium;
    if (chromium) return chromium;
  }
  throw new Error("Playwright is not available. Set PLAYWRIGHT_MODULE.");
}

const DIST = new URL("../dist/public/", import.meta.url).pathname;
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain",
  ".xml": "application/xml",
};

async function startServer() {
  if (!existsSync(path.join(DIST, "index.html"))) {
    throw new Error("Build the app first: " + DIST);
  }
  const worker = (await import(pathToFileURL(path.join(DIST, "_worker.js")).href)).default;
  const env = {
    ASSETS: {
      async fetch(input) {
        const request = input instanceof Request ? input : new Request(input);
        const url = new URL(request.url);
        const file = path.resolve(DIST, "." + decodeURIComponent(url.pathname));
        if (!file.startsWith(path.resolve(DIST) + path.sep) || !existsSync(file) || !(await fs.stat(file)).isFile()) {
          return new Response("Not Found", { status: 404 });
        }
        return new Response(request.method === "HEAD" ? null : await fs.readFile(file), {
          status: 200,
          headers: { "content-type": types[path.extname(file)] || "application/octet-stream" },
        });
      },
    },
    UPSTREAM: {
      async fetch() {
        return Response.json({ error: "API unavailable in local Studio error test" }, { status: 503 });
      },
    },
  };
  const server = http.createServer(async (req, res) => {
    try {
      const address = server.address();
      const response = await worker.fetch(
        new Request("http://127.0.0.1:" + address.port + req.url, { method: req.method }),
        env,
      );
      const headers = {};
      response.headers.forEach((value, key) => { headers[key] = value; });
      res.writeHead(response.status, headers);
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      res.writeHead(500);
      res.end(String(error));
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return server;
}


const SECRET = "fake-secret-value";
const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlIn0.c2lnbmF0dXJl";
const MARKER = "QA_STUDIO_RAW";
const RAW_ERROR = MARKER + " internal failure token=" + SECRET + " " + JWT;
const FIXED = "The Architect couldn't answer that. The form still works; try rephrasing.";
const ADDRESS = "GCNCQ6RRVEERQXWGKB3XMRK6VGJRIHGT5UTDAAU6QEU5NL2AHFOJDYLC";
const VIEWPORTS = [[390, 844], [375, 812]];

let browser;
let server;
let passed = 0;
let failed = 0;

async function runCase(name, width, height, route, fn) {
  const context = await browser.newContext({
    viewport: { width, height },
    isMobile: true,
    hasTouch: true,
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const consoleLogs = [];
    const pageErrors = [];
    const state = { handler: null, requests: [] };

    await context.addInitScript((secrets) => {
      window.__leaks = [];
      window.__logs = [];
      const check = () => {
        const html = document.documentElement ? document.documentElement.outerHTML : "";
        for (const secret of secrets) {
          if (html.includes(secret)) window.__leaks.push(secret);
        }
      };
      new MutationObserver(check).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
      for (const method of ["error", "warn", "log", "info", "debug"]) {
        const original = console[method].bind(console);
        console[method] = (...args) => {
          window.__logs.push({
            method,
            rawError: args.some((arg) => arg instanceof Error),
            values: args.map((arg) => {
              if (arg instanceof Error) return arg.name + ": " + arg.message;
              if (typeof arg === "string") return arg;
              try { return JSON.stringify(arg); } catch { return String(arg); }
            }),
          });
          original(...args);
        };
      }
    }, [SECRET, JWT, MARKER]);

    page.on("console", async (message) => {
      const values = await Promise.all(message.args().map(async (arg) => {
        try {
          const value = await arg.evaluate((v) => v instanceof Error ? v.name + ": " + v.message : v);
          return typeof value === "string" ? value : JSON.stringify(value);
        } catch {
          return message.text();
        }
      }));
      consoleLogs.push(message.text() + " " + values.join(" "));
    });
    page.on("pageerror", (error) => pageErrors.push(error.message));

    if (route === "/admin/features") {
      await context.addInitScript(() => sessionStorage.setItem("lumina_feature_admin_token", "local-test-admin"));
    }

    await context.route("**/*", async (r) => {
      const url = new URL(r.request().url());
      if (url.pathname.startsWith("/api/")) {
        const request = r.request();
        state.requests.push({ path: url.pathname, body: request.postData() });
        if (state.handler && await state.handler(r, url)) return;
        if (url.pathname === "/api/features") return r.fulfill({ json: {} });
        if (url.pathname === "/api/billing/plans") return r.fulfill({ json: { plans: [] } });
        return r.fulfill({ json: {} });
      }
      if (url.origin === new URL(base).origin) return r.continue();
      return r.abort();
    });

    const fail = (r) => r.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ error: RAW_ERROR, secret: SECRET }),
    });

    const assertSafe = async () => {
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const html = await page.content();
      const data = await page.evaluate(() => ({ leaks: window.__leaks, logs: window.__logs }));
      for (const secret of [SECRET, JWT, MARKER]) {
        assert.equal(html.includes(secret), false, "DOM exposed " + secret);
        assert.equal(data.leaks.includes(secret), false, "DOM transiently exposed " + secret);
      }
      const serialized = JSON.stringify({ data: data.logs, consoleLogs, pageErrors });
      for (const secret of [SECRET, JWT]) {
        assert.equal(serialized.includes(secret), false, "console exposed " + secret);
      }
      assert.equal(data.logs.some((log) => log.rawError), false, "raw Error object logged");
      assert.deepEqual(pageErrors, [], "unhandled page errors");
      return data.logs;
    };

    try {
      await page.goto(base + route, { waitUntil: "load" });
      await fn({ page, state, fail, assertSafe });
      await assertSafe();
      passed++;
      console.log("ok - " + name + " " + width + "x" + height);
    } catch (error) {
      // Release any held responses so closing the context cannot hang.
      if (state.cleanup) state.cleanup();
      failed++;
      console.error("not ok - " + name + " " + width + "x" + height + "\n" + String(error?.stack || error));
    }
  } finally {
    await context.close();
  }
}

let base;

try {
  const chromium = await loadChromium();
  server = process.env.LUMINA_BASE_URL ? null : await startServer();
  base = (process.env.LUMINA_BASE_URL || "http://127.0.0.1:" + server.address().port).replace(/\/$/, "");
  const executablePath = process.env.CHROME_PATH ||
    [chromium.executablePath(), "/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) => p && existsSync(p));
  browser = await chromium.launch({ executablePath });

  for (const [width, height] of VIEWPORTS) {
    await runCase("Studio redacts errors and retries the last message", width, height, "/studio", async ({ page, state, fail, assertSafe }) => {
      const requests = [];
      let release;
      const held = new Promise((resolve) => { release = resolve; });
      state.cleanup = release;
      state.handler = async (r, url) => {
        if (url.pathname !== "/api/studio/architect") return false;
        const payload = JSON.parse(r.request().postData());
        requests.push(payload);
        if (requests.length <= 2) {
          await fail(r);
        } else {
          await held;
          await r.fulfill({
            status: 200,
            json: {
              reply: "Architect retry succeeded.",
              token: payload.token,
              contract: payload.contract,
              questions: [],
              warnings: [],
              files: null,
              explanation: "",
              auditNotes: [],
            },
          });
        }
        return true;
      };

      const submitted = "Create a rewards token called PIZZA";
      await page.locator("#chat-input").fill(submitted);
      await page.locator("#chat-form").getByRole("button", { name: "Send", exact: true }).click();

      const alert = page.getByRole("alert").filter({ hasText: FIXED });
      await alert.waitFor({ state: "visible" });
      assert.equal((await alert.locator("p").innerText()).trim(), FIXED);
      const logs = await assertSafe();
      const studioLogs = logs.filter((log) => log.values[0] === "[Lumina] Studio Architect request failed:");
      assert.equal(studioLogs.length, 1, JSON.stringify(logs));
      assert.deepEqual(JSON.parse(studioLogs[0].values[1]), {
        name: "Error",
        message: MARKER + " internal failure token=[REDACTED] [REDACTED]",
        componentStack: "",
      });

      const retry = alert.getByRole("button", { name: "Retry", exact: true });
      const box = await retry.boundingBox();
      assert.ok(box && box.width >= 44 && box.height >= 44, "Retry must be at least 44x44: " + JSON.stringify(box));
      console.log("  Retry size: " + box.width + "x" + box.height);

      if (width === 390 && process.env.LUMINA_SCREENSHOT_PATH) {
        await fs.mkdir(path.dirname(process.env.LUMINA_SCREENSHOT_PATH), { recursive: true });
        await alert.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({ path: process.env.LUMINA_SCREENSHOT_PATH });
      }

      await page.locator("#chat-input").fill("A different unsent draft");
      await retry.click();
      await page.waitForFunction(() => window.__logs.filter((log) => log.values[0] === "[Lumina] Studio Architect request failed:").length === 2);
      await alert.waitFor({ state: "visible" });
      assert.equal(requests.length, 2);
      assert.deepEqual(requests[1], requests[0]);
      await assertSafe();

      // Dispatch two clicks before React rerenders to exercise the synchronous lock.
      await retry.evaluate((button) => {
        button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      const loading = page.getByRole("status").filter({ hasText: "Retrying…" });
      await loading.waitFor({ state: "visible" });
      assert.equal(await loading.getAttribute("aria-busy"), "true");
      const pending = loading.getByRole("button", { name: "Retrying…", exact: true });
      assert.equal(await pending.isDisabled(), true);
      const send = page.locator("#chat-form").getByRole("button", { name: "Send", exact: true });
      assert.equal(await send.isDisabled(), true);
      await pending.evaluate((button) => button.dispatchEvent(new MouseEvent("click", { bubbles: true })));
      await page.locator("#chat-form").evaluate((form) => form.requestSubmit());
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal(requests.length, 3, "only one retry request may be in flight");
      assert.deepEqual(requests[2], requests[0]);
      assert.equal(requests[2].message, submitted);

      release();
      await page.locator("#chat-messages").getByText("Architect retry succeeded.", { exact: true }).waitFor({ state: "visible" });
      await loading.waitFor({ state: "hidden" });
      assert.equal(await alert.count(), 0);
      assert.equal(await page.locator("#chat-messages").getByText(submitted, { exact: true }).count(), 1);
      assert.equal(await page.locator("#chat-input").inputValue(), "A different unsent draft");
      assert.equal(await send.isEnabled(), true);
      assert.equal(requests.length, 3);
    });

    await runCase("Studio wallet, progress, and download errors", width, height, "/studio", async ({ page, state, fail, assertSafe }) => {
      let success = false;
      state.handler = async (r, url) => {
        if (!url.pathname.startsWith("/api/studio/")) return false;
        if (!success) await fail(r);
        else if (url.pathname === "/api/studio/run-kit") {
          await r.fulfill({ status: 200, contentType: "application/zip", body: "test" });
        } else {
          await r.fulfill({ json: { message: "Wallet checked.", steps: [], results: [] } });
        }
        return true;
      };

      const checkError = async (button, message) => {
        await button.click();
        const alert = page.getByRole("alert").filter({ hasText: message });
        await alert.waitFor({ state: "visible" });
        await assertSafe();
        success = true;
        await alert.getByRole("button", { name: "Retry", exact: true }).click();
        await alert.waitFor({ state: "hidden" });
        success = false;
      };

      await page.locator('[data-tab="wallets"]').click();
      await page.locator("#btn-demo-keypairs").click();
      await checkError(page.locator("#btn-verify-issuer"), "Could not check the issuer wallet. Please try again.");
      await checkError(page.locator("#btn-verify-dist"), "Could not check the distributor wallet. Please try again.");
      await page.locator('[data-tab="progress"]').click();
      await checkError(page.locator("#btn-run-pipeline"), "Could not check progress. Please try again.");
      await checkError(page.getByRole("button", { name: "Check pi.toml", exact: true }), "Could not check pi.toml. Please try again.");
      await page.locator('[data-tab="launch"]').click();
      await checkError(page.locator("#btn-export-bundle"), "Could not download the run kit. Please try again.");
    });

    const cases = [
      { route: "/support", api: ["/api/support/items"], message: "Could not load the public board." },
      { route: "/pro", api: ["/api/billing/plans"], message: "Could not load plans." },
      { route: "/admin/features", api: ["/api/admin/features"], message: "Could not load feature flags." },
      {
        route: "/history", api: ["/api/intel/history"], message: "Couldn't load history.",
        action: async (page) => {
          await page.locator("#history-address").fill(ADDRESS);
          await page.getByRole("button", { name: "Load Pi history", exact: true }).click();
        },
      },
      {
        route: "/history", api: ["/api/intel/receipts"], message: "Could not export receipts. Please try again.",
        action: async (page) => {
          await page.locator("#history-address").fill(ADDRESS);
          await page.getByRole("button", { name: "Export CSV", exact: true }).click();
        },
      },
      {
        route: "/shield", api: ["/api/intel/shield"], message: "Shield check failed.",
        action: async (page) => {
          await page.locator("#shield-message").fill("example.com");
          await page.getByRole("button", { name: "Check with Lumina Shield", exact: true }).click();
        },
      },
      {
        route: "/shield", api: ["/api/intel/shield"],
        message: "Unrecognized address or URL format — paste a valid Pi wallet address (G...), https:// URL, or domain (e.g. example.com) to scan",
        invalidShield: true,
        action: async (page) => {
          await page.locator("#shield-message").fill("example.com");
          await page.getByRole("button", { name: "Check with Lumina Shield", exact: true }).click();
        },
      },
      {
        route: "/watchtower", api: ["/api/intel/watchtower"], message: "Watchtower couldn't refresh.",
        action: async (page) => {
          await page.locator("#watch-address").fill(ADDRESS);
          await page.getByRole("button", { name: "Add wallet", exact: true }).click();
          await page.getByRole("button", { name: "Refresh watchtower", exact: true }).click();
        },
      },
    ];

    for (const c of cases) {
      await runCase("Fixed error on " + c.route + " (" + c.message.split(".")[0] + ")", width, height, c.route, async ({ page, state, fail, assertSafe }) => {
        // The initial page request may already have happened, so reload with the failure mocked.
        state.handler = async (r, url) => {
          if (!c.api.includes(url.pathname)) return false;
          if (c.invalidShield) {
            await r.fulfill({ json: { valid: false, findings: [{ level: "invalid", message: RAW_ERROR }] } });
          } else {
            await fail(r);
          }
          return true;
        };
        await page.reload({ waitUntil: "load" });
        if (c.action) await c.action(page);
        const alert = page.getByRole("alert").filter({ hasText: c.message });
        await alert.first().waitFor({ state: "visible" });
        const logs = await assertSafe();
        if (!c.invalidShield) {
          assert.ok(logs.some((log) => log.values[0]?.startsWith("[Lumina]") && log.values.join(" ").includes("[REDACTED]")), JSON.stringify(logs));
        }
      });
    }

    await runCase("Watchtower Retry is at least 44x44 and refreshes again", width, height, "/watchtower", async ({ page, state, fail }) => {
      const requests = [];
      state.handler = async (r, url) => {
        if (url.pathname !== "/api/intel/watchtower") return false;
        requests.push(JSON.parse(r.request().postData()));
        if (requests.length <= 2) await fail(r);
        else await r.fulfill({ status: 200, json: { lockups: [], alerts: [] } });
        return true;
      };
      await page.locator("#watch-address").fill(ADDRESS);
      await page.getByRole("button", { name: "Add wallet", exact: true }).click();
      await page.getByRole("button", { name: "Refresh watchtower", exact: true }).click();

      const alert = page.locator('[role="alert"]').filter({ hasText: "Watchtower couldn't refresh." });
      const retry = alert.getByRole("button", { name: "Retry", exact: true });
      await retry.waitFor({ state: "visible" });
      assert.equal(requests.length, 1);
      for (const expected of [2, 3]) {
        assert.equal(await alert.locator("p").innerText(), "Watchtower couldn't refresh.");
        assert.equal((await retry.innerText()).trim(), "Retry");
        await retry.scrollIntoViewIfNeeded();
        const box = await retry.boundingBox();
        assert.ok(box && box.width >= 44 && box.height >= 44, "Retry must be at least 44x44: " + JSON.stringify(box));
        if (expected === 2 && process.env.LUMINA_WATCHTOWER_SCREENSHOT_DIR) {
          await page.screenshot({ path: path.join(process.env.LUMINA_WATCHTOWER_SCREENSHOT_DIR, "watchtower-error-" + width + ".png") });
        }
        const response = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/intel/watchtower");
        await retry.tap();
        await response;
        assert.equal(requests.length, expected);
        if (expected === 2) await retry.waitFor({ state: "visible" });
      }
      await page.locator('[data-next-unlock="none"]').waitFor({ state: "visible" });
      assert.equal(await alert.count(), 0);
      assert.deepEqual(requests[1], requests[0]);
      assert.deepEqual(requests[2], requests[0]);
    });

  }
} finally {
  if (browser) await browser.close();
  if (server) await new Promise((resolve) => server.close(resolve));
}

console.log(JSON.stringify({ passed, failed }));
process.exit(failed ? 1 : 0);
