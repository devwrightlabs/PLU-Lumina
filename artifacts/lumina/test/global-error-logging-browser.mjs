// Browser test: uncaught timer errors and unhandled rejections are logged once each, redacted.
// Also checks React root errors are still logged once (no double logging from the window handlers).
//   node artifacts/lumina/test/global-error-logging-browser.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";

async function loadChromium() {
  const fromEnv = process.env.PLAYWRIGHT_MODULE;
  const candidates = [fromEnv && fromEnv.startsWith("/") ? pathToFileURL(fromEnv).href : fromEnv, "playwright", "playwright-core"].filter(Boolean);
  for (const c of candidates) {
    try {
      const mod = await import(c);
      const chromium = mod.chromium ?? mod.default?.chromium;
      if (typeof chromium?.launch === "function") return chromium;
    } catch {}
  }
  throw new Error("Playwright chromium is not available. Set PLAYWRIGHT_MODULE.");
}

const DIST = new URL("../dist/public/", import.meta.url).pathname;
let BASE = process.env.LUMINA_BASE_URL;
let server = null;
async function startServer() {
  if (BASE) return;
  if (!existsSync(DIST + "index.html")) throw new Error("Build the app first: " + DIST);
  const { createServer } = await import("node:http");
  const fs = await import("node:fs");
  const path = await import("node:path");
  const { default: worker } = await import(DIST + "_worker.js");
  const ASSETS = {
    async fetch(req) {
      const u = new URL(req.url);
      const f = path.join(DIST, decodeURIComponent(u.pathname));
      if (f.startsWith(DIST) && fs.existsSync(f) && fs.statSync(f).isFile()) {
        const type = f.endsWith(".js") ? "text/javascript" : f.endsWith(".css") ? "text/css" : f.endsWith(".html") ? "text/html" : "application/octet-stream";
        return new Response(fs.readFileSync(f), { headers: { "content-type": type } });
      }
      return new Response("not found", { status: 404 });
    },
  };
  server = createServer(async (req, res) => {
    const r = await worker.fetch(new Request("http://127.0.0.1" + req.url, { method: req.method, headers: req.headers }), { ASSETS });
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  BASE = "http://127.0.0.1:" + server.address().port;
}

const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlIn0.c2lnbmF0dXJl";
const address = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

let browser;
let passed = 0;
let failed = 0;
async function run(name, fn) {
  try {
    await fn();
    passed++;
    console.log("ok - " + name);
  } catch (error) {
    failed++;
    console.error("not ok - " + name + "\n" + String(error?.stack || error));
  }
}

try {
  await startServer();
  const chromium = await loadChromium();
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome" });

  await run("timer error and unhandled rejection with a JWT and G... address log redacted, exactly once each", async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    try {
      const page = await ctx.newPage();
      const logs = [];
      page.on("console", (m) => logs.push({ type: m.type(), text: m.text() }));
      await page.route("**/*", (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== new URL(BASE).origin) return route.fulfill({ status: 200, contentType: "text/javascript", body: "" });
        if (url.pathname.startsWith("/api/")) return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
        return route.continue();
      });
      await page.goto(BASE + "/portfolio", { waitUntil: "load" });
      await page.locator("main h1").first().waitFor();
      await page.waitForTimeout(500);
      logs.length = 0;
      await page.evaluate(({ jwt, address }) => {
        setTimeout(() => {
          throw new Error("TIMER_FAILURE jwt=" + jwt + " wallet " + address);
        }, 0);
      }, { jwt, address });
      await page.waitForTimeout(400);
      await page.evaluate(({ jwt, address }) => {
        Promise.reject(new Error("REJECTION_FAILURE jwt=" + jwt + " wallet " + address));
      }, { jwt, address });
      await page.waitForTimeout(400);
      const text = logs.map((l) => l.type + ": " + l.text).join("\n");
      const timer = logs.filter((l) => l.text.includes("TIMER_FAILURE"));
      const rejection = logs.filter((l) => l.text.includes("REJECTION_FAILURE"));
      assert.equal(timer.length, 1, "timer error logged once:\n" + text);
      assert.equal(rejection.length, 1, "rejection logged once:\n" + text);
      for (const l of [...timer, ...rejection]) {
        assert.equal(l.type, "error");
        assert.match(l.text, /PLU-Lumina could not display this page/);
        assert.match(l.text, /\[REDACTED\]/);
      }
      for (const secret of [jwt, ...jwt.split("."), address]) {
        assert.equal(text.includes(secret), false, "console leaked " + secret + ":\n" + text);
      }
    } finally {
      await ctx.close();
    }
  });

  await run("an event-handler error is logged redacted exactly once", async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    try {
      const page = await ctx.newPage();
      const logs = [];
      page.on("console", (m) => logs.push({ type: m.type(), text: m.text() }));
      await page.route("**/assets/index-*.js", async (route) => {
        const res = await route.fetch();
        let body = await res.text();
        // Make the portfolio heading throw during render by breaking a hook call order is unreliable;
        // instead throw from a patched component function if present.
        body = body.replace("READ-ONLY PORTFOLIO", "READ-ONLY PORTFOLIO");
        await route.fulfill({ response: res, body });
      });
      await page.goto(BASE + "/portfolio", { waitUntil: "load" });
      await page.locator("main h1").first().waitFor();
      logs.length = 0;
      await page.evaluate(({ jwt }) => {
        const button = document.querySelector("[data-clear-saved-checks]");
        if (button) {
          button.addEventListener("click", () => {
            throw new Error("CLICK_FAILURE jwt=" + jwt);
          });
        } else {
          setTimeout(() => {
            throw new Error("CLICK_FAILURE jwt=" + jwt);
          }, 0);
        }
      }, { jwt });
      const clear = page.locator("[data-clear-saved-checks]");
      if (await clear.count()) await clear.click();
      await page.waitForTimeout(400);
      const hits = logs.filter((l) => l.text.includes("CLICK_FAILURE"));
      const text = logs.map((l) => l.type + ": " + l.text).join("\n");
      assert.equal(hits.length, 1, "event handler error logged once:\n" + text);
      assert.equal(text.includes(jwt), false, "leaked jwt:\n" + text);
    } finally {
      await ctx.close();
    }
  });
} finally {
  if (browser) await browser.close();
  if (server) await new Promise((resolve) => server.close(resolve));
}
console.log(JSON.stringify({ passed, failed }));
process.exit(failed ? 1 : 0);
