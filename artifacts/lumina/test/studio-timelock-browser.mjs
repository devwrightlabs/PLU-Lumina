// Verify that selecting Community Time-Lock requests a 30-day contract kit.
// Run after building the app: node artifacts/lumina/test/studio-errors-browser.mjs
// Optional: PLAYWRIGHT_MODULE, CHROME_PATH.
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



const expectedName = "Community Time-Lock";
const expectedLabel = "TIMELOCK · claim after 30 days";
const expectedDescription = "Tokens lock only after you transfer them to the generated contract; claims unlock 30 days after the contract is initialized. PLU-Lumina never holds or controls them. Unaudited — test on Testnet first.";

let browser;
let server;
try {
  server = await startServer();
  const origin = "http://127.0.0.1:" + server.address().port;
  const chromium = await loadChromium();
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
    args: ["--host-resolver-rules=MAP *.pages.dev ~NOTFOUND, MAP *.workers.dev ~NOTFOUND, MAP devwrightlabs.in ~NOTFOUND, MAP *.devwrightlabs.in ~NOTFOUND"],
  });
  for (const [width, height] of [[390, 844], [375, 812]]) {
    const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: "block" });
    const requests = [];
    await context.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === "/api/studio/contract-kit") {
        requests.push({ method: request.method(), body: request.postDataJSON() });
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ files: { "src/lib.rs": "// generated time-lock contract" }, experimental: true, explanation: "Experimental Soroban contracts for Testnet. Unaudited." }),
        });
      }
      if (url.pathname.startsWith("/api") || url.pathname === "/health") {
        return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Local test upstream unavailable" }) });
      }
      return route.continue();
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(origin + "/studio");
    const card = page.locator('[data-quick-start="community-time-lock"]');
    await card.waitFor({ state: "visible" });
    assert.deepEqual(
      (await card.innerText()).split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
      [expectedName, expectedLabel, expectedDescription],
    );
    assert.doesNotMatch(await page.locator("#pioneer-quick-starts").innerText(), /escrow/i);
    assert.equal(requests.length, 0);

    const requestPromise = page.waitForRequest((request) => new URL(request.url()).pathname === "/api/studio/contract-kit");
    await card.click();
    await requestPromise;
    assert.equal(requests.length, 1);
    assert.equal(requests[0].method, "POST");
    assert.equal(requests[0].body.lockupDays, 30);
    assert.equal(requests[0].body.network, "testnet");

    await page.waitForFunction(() => document.querySelector("#wizard-ticker")?.value === "TIMELOCK");
    await page.locator('[data-quick-start="merchant-loyalty"]').click();
    assert.equal(requests.length, 1, "Other quick-starts should not request the time-lock contract kit");
    assert.deepEqual(errors, []);
    console.log("Community Time-Lock " + width + "x" + height + ": exact copy shown; selecting it sent lockupDays 30 to /studio/contract-kit.");
    await context.close();
  }
} finally {
  if (browser) await browser.close();
  if (server) await new Promise((resolve) => server.close(resolve));
}
