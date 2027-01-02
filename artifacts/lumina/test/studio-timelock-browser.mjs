// Verify on-demand contract generation and freeze disclosure.
// Run after building the app: node artifacts/lumina/test/studio-timelock-browser.mjs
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

const disclosure = "Freezable: the admin (you) can pause this contract's payouts, claims and minting.";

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
    let release;
    const firstResponse = new Promise((resolve) => { release = resolve; });
    await context.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === "/api/studio/contract-kit" || url.pathname === "/studio/contract-kit") {
        requests.push({ method: request.method(), body: request.postDataJSON() });
        if (requests.length === 1) await firstResponse;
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
      [expectedName, expectedLabel, expectedDescription, disclosure],
    );
    assert.doesNotMatch(await page.locator("#pioneer-quick-starts").innerText(), /escrow/i);
    assert.equal((await card.locator('[data-freeze-disclosure="card"]').innerText()), disclosure);
    assert.equal(requests.length, 0);

    const ids = await page.locator("[data-quick-start]").evaluateAll((els) => els.map((el) => el.getAttribute("data-quick-start")));
    assert.equal(ids.length, 4);
    for (const id of ids) {
      const item = page.locator('[data-quick-start="' + id + '"]');
      await item.click();
      assert.equal((await item.innerText()).includes(disclosure), id === "community-time-lock");
    }
    await page.waitForTimeout(200);
    assert.equal(requests.length, 0, "Selecting quick-start cards must not generate a contract");

    const checkDisclosure = async (enabled) => {
      await page.goto(origin + "/studio");
      await card.waitFor({ state: "visible" });
      await page.locator('[data-quick-start="' + (enabled ? "community-time-lock" : "merchant-loyalty") + '"]').click();
      const check = async (selector, count) => {
        const loc = page.locator(selector);
        assert.equal(await loc.count(), enabled ? count : 0, selector + " freezable=" + enabled);
        for (const text of await loc.allTextContents()) assert.equal(text, disclosure);
      };
      await page.locator('[data-tab="token"]').click();
      await check('[data-freeze-disclosure="wizard"]', 1);
      await check('[data-freeze-disclosure="form"]', 1);
      await check('[data-freeze-disclosure="summary"]', 2);
      await page.getByRole("button", { name: "Next: safety switches" }).click();
      await check('[data-freeze-disclosure="wizard"]', 1);
      const toggle = page.getByRole("button", { name: /No freeze trap/ });
      await toggle.click();
      assert.equal(await page.locator('[data-freeze-disclosure="wizard"]').count(), enabled ? 0 : 1);
      await toggle.click();
      await check('[data-freeze-disclosure="wizard"]', 1);
      await page.getByRole("button", { name: "Review and launch" }).click();
      await check('[data-freeze-disclosure="summary"]', 3);
      await page.locator('[data-tab="contract"]').click();
      await check('[data-freeze-disclosure="summary"]', 4);
      await page.locator('[data-tab="launch"]').click();
      await check('[data-freeze-disclosure="summary"]', 4);
    };
    await checkDisclosure(true);
    await checkDisclosure(false);
    await page.waitForTimeout(200);
    assert.equal(requests.length, 0, "Browsing and editing must not generate a contract");

    await card.click();
    await page.waitForFunction(() => document.querySelector("#wizard-ticker")?.value === "TIMELOCK");

    const requestPromise = page.waitForRequest((request) => new URL(request.url()).pathname === "/api/studio/contract-kit");
    await page.locator("#btn-generate-contract-kit").evaluate((button) => {
      button.click();
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await requestPromise;
    await page.waitForTimeout(700);
    assert.equal(requests.length, 1, "A rapid double tap must send exactly one request");
    // The in-flight guard also blocks another action after the debounce window.
    await page.locator("#btn-download-contract-kit").dispatchEvent("click");
    await page.waitForTimeout(100);
    assert.equal(requests.length, 1);
    release();
    await page.getByText("// generated time-lock contract", { exact: true }).waitFor({ state: "visible" });
    assert.deepEqual(requests[0], {
      method: "POST",
      body: {
        network: "testnet",
        mode: "utility",
        name: "pi_utility_contract",
        rate: "10",
        period: "2592000",
        decimals: "7",
        mintable: false,
        burnable: false,
        freezable: true,
        vestingDays: "0",
        lockupDays: 30,
        feeBps: "0",
      },
    });

    await page.locator('[data-quick-start="creator-pass"]').click();
    await page.waitForTimeout(200);
    assert.equal(requests.length, 1, "Other quick-starts should not request the contract kit when selected");
    const downloadPromise = page.waitForEvent("download");
    await page.locator("#btn-download-contract-kit").evaluate((button) => {
      button.click();
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const download = await downloadPromise;
    assert.equal(download.suggestedFilename(), "pi_utility_contract-contract-kit.zip");
    assert.equal(requests.length, 2);
    assert.equal(requests[1].body.lockupDays, "none");
    assert.equal(requests[1].body.freezable, false);
    assert.equal(requests[1].body.burnable, false);
    assert.equal(requests[1].body.vestingDays, "0");
    const beforeBrowsing = requests.length;
    for (const mode of ["utility", "subscription"]) {
      if (mode === "utility") await page.locator('[data-quick-start="merchant-loyalty"]').click();
      else await page.getByRole("button", { name: /Members Club/ }).click();
      if (await page.getByRole("button", { name: "Next: safety switches" }).count()) {
        await page.getByRole("button", { name: "Next: safety switches" }).click();
      }
      assert.equal(await page.getByRole("button", { name: /Members Club/ }).count(), 1);
      assert.doesNotMatch(await page.locator("body").innerText(), /\bDAO\b/);
      for (const name of ["Fixed supply", "Lock creator allocation", "No freeze trap"]) {
        assert.equal(await page.getByRole("button", { name: new RegExp("^" + name) }).count(), mode === "utility" ? 1 : 0, mode + " wizard " + name);
      }
      assert.equal(await page.getByRole("button", { name: /^Allow burn/ }).count(), 0);
      await page.getByRole("button", { name: "Review and launch" }).click();
      await page.locator('[data-tab="token"]').click();
      const formLabels = (await page.locator("label").allTextContents()).map((text) => text.trim());
      for (const label of ["Decimals", "Vesting days", "Fee bps", "Lockup days"]) {
        const expected = mode === "utility" && (label === "Fee bps" || label === "Lockup days");
        assert.equal(formLabels.includes(label), expected, mode + " form " + label);
      }
      assert.equal(await page.getByRole("button", { name: "burnable", exact: true }).count(), 0);
      for (const flag of ["mintable", "freezable"]) {
        assert.equal(await page.getByRole("button", { name: flag, exact: true }).count(), mode === "utility" ? 1 : 0);
      }
      const xray = await page.locator("#contract-xray").innerText();
      assert.doesNotMatch(xray, /burn|vesting|recorded only/i);
      if (mode === "subscription") assert.doesNotMatch(xray, /lockup|freeze|mint|fixed/i);
    }
    assert.equal(requests.length, beforeBrowsing);

    assert.deepEqual(errors, []);
    console.log("Community Time-Lock " + width + "x" + height + ": selection sent 0 requests; explicit generate and download sent 1 each; freeze disclosure verified.");
    await context.close();
  }
} finally {
  if (browser) await browser.close();
  if (server) await new Promise((resolve) => server.close(resolve));
}
