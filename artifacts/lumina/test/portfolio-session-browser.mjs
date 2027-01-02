// Browser tests for the Portfolio load gate and sign-out clearing.
// Run after building the app:
//   PORT=4173 BASE_PATH=/ NODE_ENV=production pnpm --filter @workspace/lumina run build
//   node artifacts/lumina/test/portfolio-session-browser.mjs
// Optional: LUMINA_BASE_URL to test an already running server, PLAYWRIGHT_MODULE to point at playwright.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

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

// ---- Cross-tab: sign-out and Clear saved checks must reach other open tabs. ----

const SIGN_OUT_MARKER = "lumina-signout-marker";
const CLEAR_MARKER = "lumina-clear-checks-marker";

async function setupTabs(count = 2, uid = "alice") {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const pending = [];
  await ctx.route("**/api/**", async (route) => {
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
  await ctx.addInitScript(
    ([s, recent]) => {
      if (!localStorage.getItem("lumina-state")) localStorage.setItem("lumina-state", s);
      if (!localStorage.getItem(recent)) localStorage.setItem(recent, JSON.stringify([{ target: "alice scanned this", risk: "LOW", score: 90, finding: "ok", at: new Date().toISOString() }]));
    },
    [session(uid), RECENT],
  );
  const pages = [];
  for (let i = 0; i < count; i++) {
    const page = await ctx.newPage();
    await page.goto(BASE + "/portfolio");
    await page.locator("[data-sign-out]").waitFor();
    pages.push(page);
  }
  return { ctx, pages, pending };
}

const signedIn = (page) => page.locator("[data-sign-out]").count();
const balanceShown = (page) => page.getByText("42.0000000 Pi").count();
const changeNotes = (page) => page.locator("[data-portfolio-change]").count();
const storedStatus = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("lumina-state") || "{}").state?.piSession?.status ?? null);

async function loadedInBoth(a, b, pending) {
  for (const page of [a, b]) {
    await addWallet(page, A);
    await refresh(page);
  }
  await release(pending);
  assert.equal(await balanceShown(a), 1, "tab A shows the balance");
  assert.equal(await balanceShown(b), 1, "tab B shows the balance");
  assert.equal(await checks(a), 1, "first check saved");
}

await run("signing out in one tab signs out the other tab and clears its Portfolio screen", async () => {
  const { ctx, pages, pending } = await setupTabs(2);
  const [a, b] = pages;
  try {
    await loadedInBoth(a, b, pending);
    await a.locator("[data-sign-out]").click();
    await b.waitForTimeout(500);
    assert.equal(await signedIn(a), 0, "tab A signed out");
    assert.equal(await signedIn(b), 0, "tab B signed out too");
    assert.equal(await balanceShown(b), 0, "tab B no longer shows the previous balance");
    assert.equal(await b.locator("[data-portfolio-snapshot]").count(), 0, "tab B snapshot gone");
    assert.equal(await b.getByRole("button", { name: "Refresh valuation" }).isDisabled(), true, "tab B wallet list cleared");
    assert.equal(await checks(b), 0, "saved checks removed");
    assert.equal(await storedStatus(b), "idle", "stored session stays signed out");
    await b.reload();
    await b.waitForTimeout(500);
    assert.equal(await signedIn(b), 0, "tab B stays signed out after reload");
  } finally {
    await ctx.close();
  }
});

await run("signing out in one tab discards a late portfolio response in the other tab", async () => {
  const { ctx, pages, pending } = await setupTabs(2);
  const [a, b] = pages;
  try {
    await loadedInBoth(a, b, pending);
    await refresh(b);
    assert.equal(pending.length, 1, "tab B refresh is in flight");
    await a.locator("[data-sign-out]").click();
    await b.waitForTimeout(500);
    await release(pending);
    assert.equal(await checks(b), 0, "late response in tab B must not write the saved check back");
    assert.equal(await balanceShown(b), 0, "late response in tab B must not show the balance");
    assert.equal(await signedIn(b), 0, "tab B stays signed out");
  } finally {
    await ctx.close();
  }
});

await run("clearing saved checks in one tab discards a late response and the comparison line in the other tab", async () => {
  const { ctx, pages, pending } = await setupTabs(2);
  const [a, b] = pages;
  try {
    await loadedInBoth(a, b, pending);
    await refresh(b);
    await release(pending);
    assert.equal(await changeNotes(b), 1, "tab B shows the since-last-check line");
    await refresh(b);
    assert.equal(pending.length, 1, "tab B refresh is in flight");
    await a.locator("[data-clear-saved-checks]").click();
    await b.waitForTimeout(500);
    assert.equal(await checks(b), 0, "saved checks cleared");
    assert.equal(await changeNotes(b), 0, "tab B drops the since-last-check line");
    await release(pending);
    assert.equal(await checks(b), 0, "late response in tab B must not write the cleared check back");
    assert.equal(await signedIn(b), 1, "clearing saved checks does not sign tab B out");
    // A new refresh started after the clear in tab B still saves normally.
    await refresh(b);
    await release(pending);
    assert.equal(await checks(b), 1, "a refresh after the clear saves a new check");
  } finally {
    await ctx.close();
  }
});

// A tab that was asleep can miss the storage event. Simulate that by making the change from inside
// the tab itself: a page never receives storage events for its own writes.
async function missedSignOut(page) {
  await page.evaluate(([marker, recent]) => {
    localStorage.setItem(marker, "asleep-test-" + Date.now());
    for (const k of Object.keys(localStorage)) if (k.startsWith("plu-lumina-portfolio-last-check")) localStorage.removeItem(k);
    localStorage.removeItem(recent);
    localStorage.setItem("lumina-state", JSON.stringify({ state: { piSession: { status: "idle", user: null, luminaJwt: null, message: null } }, version: 0 }));
  }, [SIGN_OUT_MARKER, RECENT]);
}

await run("a tab that missed the sign-out event does not write a saved check back when its late response arrives", async () => {
  const { ctx, pages, pending } = await setupTabs(1);
  const [b] = pages;
  try {
    await addWallet(b, A);
    await refresh(b);
    await release(pending);
    assert.equal(await checks(b), 1);
    await refresh(b);
    assert.equal(pending.length, 1);
    await missedSignOut(b);
    await release(pending);
    assert.equal(await checks(b), 0, "late response must not write the saved check back after a missed sign-out");
    assert.equal(await signedIn(b), 0, "tab catches up and signs out");
    assert.equal(await balanceShown(b), 0, "previous balance is gone");
  } finally {
    await ctx.close();
  }
});

await run("a tab that missed the sign-out event signs out and clears Portfolio when it wakes", async () => {
  const { ctx, pages, pending } = await setupTabs(1);
  const [b] = pages;
  try {
    await addWallet(b, A);
    await refresh(b);
    await release(pending);
    await missedSignOut(b);
    await b.waitForTimeout(300);
    assert.equal(await signedIn(b), 1, "no storage event arrived, so the tab has not reacted yet");
    await b.evaluate(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
    });
    await b.waitForTimeout(400);
    assert.equal(await signedIn(b), 0, "waking tab signs out");
    assert.equal(await balanceShown(b), 0, "waking tab clears the previous balance");
  } finally {
    await ctx.close();
  }
});

await run("a tab that missed a Clear saved checks event does not write a saved check back", async () => {
  const { ctx, pages, pending } = await setupTabs(1);
  const [b] = pages;
  try {
    await addWallet(b, A);
    await refresh(b);
    await release(pending);
    assert.equal(await checks(b), 1);
    await refresh(b);
    assert.equal(pending.length, 1);
    await b.evaluate((marker) => {
      localStorage.setItem(marker, "asleep-test-" + Date.now());
      for (const k of Object.keys(localStorage)) if (k.startsWith("plu-lumina-portfolio-last-check")) localStorage.removeItem(k);
    }, CLEAR_MARKER);
    await release(pending);
    assert.equal(await checks(b), 0, "late response must not write the cleared check back");
    assert.equal(await signedIn(b), 1, "clearing saved checks does not sign the tab out");
  } finally {
    await ctx.close();
  }
});

await browser.close();
if (server) server.close();
const failed = results.filter((r) => !r.ok);
console.log(JSON.stringify({ passed: results.length - failed.length, failed: failed.length, results: results.map((r) => ({ name: r.name, ok: r.ok })) }, null, 2));
process.exit(failed.length ? 1 : 0);
