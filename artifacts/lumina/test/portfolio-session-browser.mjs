// Browser tests for the Portfolio load gate and sign-out clearing.
// Run after building the app:
//   PORT=4173 BASE_PATH=/ NODE_ENV=production pnpm --filter @workspace/lumina run build
//   node artifacts/lumina/test/portfolio-session-browser.mjs
// Optional: LUMINA_BASE_URL to test an already running server, PLAYWRIGHT_MODULE to point at playwright.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

async function loadChromium() {
  const candidates = [process.env.PLAYWRIGHT_MODULE, "playwright", "playwright-core"].filter(Boolean);
  for (const c of candidates) {
    try {
      const mod = await import(c);
      if (mod.chromium) return mod.chromium;
    } catch {}
  }
  for (const p of [
    "/usr/local/lib/pnpm/5/.pnpm/playwright@1.63.0-alpha-2026-08-31/node_modules/playwright/index.js",
  ]) {
    if (existsSync(p)) {
      const mod = createRequire(p)(p);
      return mod.chromium;
    }
  }
  throw new Error("Playwright is not available. Set PLAYWRIGHT_MODULE.");
}

const PORT = 41873;
const BASE = process.env.LUMINA_BASE_URL || "http://127.0.0.1:" + PORT;
const DIST = new URL("../dist/public/", import.meta.url).pathname;
const A = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const B = "GCNCQ6RRVEERQXWGKB3XMRK6VGJRIHGT5UTDAAU6QEU5NL2AHFOJDYLC";
const RECENT = "lumina_recent_scans_v1";

const session = (uid) =>
  JSON.stringify({ state: { piSession: { status: "connected", user: { uid, username: uid, walletAddress: null }, luminaJwt: "jwt-" + uid, message: null } }, version: 0 });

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
}

const chromium = await loadChromium();
await startServer();
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome" });
const results = [];

async function setup(uid = "alice") {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const pending = [];
  await page.route("**/api/**", async (route) => {
    const u = route.request().url();
    if (u.includes("/intel/portfolio")) {
      const body = JSON.parse(route.request().postData() || "{}");
      const addresses = body.addresses || [];
      await new Promise((resolve) => pending.push(resolve));
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ totalPi: "42.0000000", totalUsd: 1, priceUsd: 1, series: [], sandbox: false, wallets: addresses.map((address) => ({ address, balance: "42.0000000", unreachable: false })) }),
      });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });
  await page.addInitScript(
    ([s, recent]) => {
      if (!localStorage.getItem("lumina-state")) localStorage.setItem("lumina-state", s);
      if (!localStorage.getItem(recent)) localStorage.setItem(recent, JSON.stringify([{ target: "alice scanned this", risk: "LOW", score: 90, finding: "ok", at: new Date().toISOString() }]));
    },
    [session(uid), RECENT],
  );
  return { ctx, page, pending };
}

const checks = (page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("plu-lumina-portfolio-last-check")).length);
const nav = (page, href) => page.locator('nav[aria-label="Phone navigation"] a[href="' + href + '"]').click();

async function addWallet(page, address) {
  await page.fill("#port-address", address);
  await page.getByRole("button", { name: "Add wallet" }).click();
}
async function refresh(page) {
  await page.getByRole("button", { name: "Refresh valuation" }).click();
  await page.waitForTimeout(200);
}
async function release(pending) {
  while (pending.length) pending.shift()();
  await delay(700);
}

async function run(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log("ok - " + name);
  } catch (err) {
    results.push({ name, ok: false, error: String(err && err.stack || err) });
    console.log("not ok - " + name + "\n" + (err && err.stack || err));
  }
}

await run("leaving Portfolio, then signing out, blocks a late response from writing the saved check back", async () => {
  const { ctx, page, pending } = await setup();
  try {
    await page.goto(BASE + "/portfolio");
    await addWallet(page, A);
    await refresh(page);
    await release(pending);
    assert.equal(await checks(page), 1, "first check saved");
    await refresh(page);
    await nav(page, "/shield");
    await page.waitForTimeout(200);
    await page.locator("[data-sign-out]").click();
    assert.equal(await checks(page), 0, "sign-out removed saved checks");
    await release(pending);
    assert.equal(await checks(page), 0, "late response must not write the saved check back");
    assert.equal(await page.evaluate((k) => localStorage.getItem(k), RECENT), null, "sign-out clears recent scans");
  } finally {
    await ctx.close();
  }
});

await run("leaving Portfolio, returning, then clearing saved checks blocks a late response", async () => {
  const { ctx, page, pending } = await setup();
  try {
    await page.goto(BASE + "/portfolio");
    await addWallet(page, A);
    await refresh(page);
    await nav(page, "/shield");
    await page.waitForTimeout(200);
    await page.goBack();
    await page.waitForTimeout(300);
    await page.locator("[data-clear-saved-checks]").click();
    await release(pending);
    assert.equal(await checks(page), 0, "late response after leaving and clearing must not write the saved check back");
  } finally {
    await ctx.close();
  }
});

await run("leaving Portfolio, then clearing saved checks on the returned page after a completed check, blocks the late refresh", async () => {
  const { ctx, page, pending } = await setup();
  try {
    await page.goto(BASE + "/portfolio");
    await addWallet(page, A);
    await refresh(page);
    await release(pending);
    await refresh(page);
    await nav(page, "/shield");
    await page.waitForTimeout(200);
    await page.goBack();
    await page.waitForTimeout(300);
    assert.ok(page.url().endsWith("/portfolio"), "returned to Portfolio");
    // Wallet list is component state, so it is empty after leaving. The in-flight request from the first visit is still pending.
    await page.locator("[data-clear-saved-checks]").click();
    assert.equal(await checks(page), 0);
    await release(pending);
    assert.equal(await checks(page), 0, "late response must not restore cleared checks");
  } finally {
    await ctx.close();
  }
});

await run("signing out on Portfolio removes the previous balance, snapshot, wallets, and notes", async () => {
  const { ctx, page, pending } = await setup();
  try {
    await page.goto(BASE + "/portfolio");
    await addWallet(page, A);
    await refresh(page);
    await release(pending);
    assert.equal(await page.getByText("42.0000000 Pi").count(), 1);
    assert.equal(await page.locator("[data-portfolio-snapshot]").count(), 1);
    await page.locator("[data-sign-out]").click();
    await page.waitForTimeout(300);
    assert.equal(await page.getByText("42.0000000 Pi").count(), 0, "balance gone");
    assert.equal(await page.locator("[data-portfolio-snapshot]").count(), 0, "snapshot gone");
    assert.equal(await page.locator("[data-snapshot-preview]").count(), 0, "snapshot preview gone");
    assert.equal(await page.locator("[data-portfolio-change]").count(), 0, "change note gone");
    assert.equal(await page.getByRole("button", { name: "Refresh valuation" }).isDisabled(), true, "wallet list cleared");
    assert.equal(await page.locator("[data-sign-out]").count(), 0);
  } finally {
    await ctx.close();
  }
});

await run("changing the wallet list drops a response for the previous wallet set", async () => {
  const { ctx, page, pending } = await setup();
  try {
    await page.goto(BASE + "/portfolio");
    await addWallet(page, A);
    await refresh(page);
    await addWallet(page, B);
    await page.waitForTimeout(200);
    await release(pending);
    assert.equal(await checks(page), 0, "response for the old wallet set is not saved");
    assert.equal(await page.getByText("42.0000000 Pi").count(), 0, "response for the old wallet set is not shown");
  } finally {
    await ctx.close();
  }
});

await browser.close();
if (server) server.close();
const failed = results.filter((r) => !r.ok);
console.log(JSON.stringify({ passed: results.length - failed.length, failed: failed.length, results: results.map((r) => ({ name: r.name, ok: r.ok })) }, null, 2));
process.exit(failed.length ? 1 : 0);
