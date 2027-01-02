// Browser tests for the Jan 1 QA fixes: sign-in fallback outside Pi Browser, the home toast
// after an early sign-out, the Portfolio error state, invalid Add wallet input, and the signed-in header.
// Run after building the app:
//   PORT=4173 BASE_PATH=/ NODE_ENV=production pnpm --filter @workspace/lumina run build
//   node artifacts/lumina/test/qa-ux-browser.mjs
// Optional: LUMINA_BASE_URL to test an already running server, PLAYWRIGHT_MODULE to point at playwright.
import assert from "node:assert/strict";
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

const PORT = 41874;
const BASE = process.env.LUMINA_BASE_URL || "http://127.0.0.1:" + PORT;
const DIST = new URL("../dist/public/", import.meta.url).pathname;
const A = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const PI_UA = "Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0 Mobile Safari/537.36 PiBrowser/1.17.1";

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
    if (url.pathname.startsWith("/api/")) {
      res.writeHead(503, { "content-type": "application/json" });
      res.end('{"error":"unavailable"}');
      return;
    }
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
let passed = 0;
let failed = 0;

async function run(name, fn) {
  try {
    await fn();
    passed++;
    console.log("ok - " + name);
  } catch (err) {
    failed++;
    console.log("not ok - " + name + "\n" + (err && err.stack || err));
  }
}

async function openPage({ width = 390, height = 844, uid = null, userAgent, hangPi = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, userAgent });
  if (uid) await ctx.addInitScript((s) => localStorage.setItem("lumina-state", s), session(uid));
  if (hangPi) {
    await ctx.addInitScript(() => {
      document.addEventListener("DOMContentLoaded", () => {
        if (window.Pi) window.Pi.authenticate = () => new Promise(() => {});
      });
    });
  }
  const page = await ctx.newPage();
  return { ctx, page };
}

async function visibleAlerts(page) {
  return page.evaluate(() => {
    const header = document.querySelector("header").getBoundingClientRect();
    const nav = document.querySelector('nav[aria-label="Phone navigation"]')?.getBoundingClientRect();
    return [...document.querySelectorAll('[role="alert"]')]
      .filter((e) => e.getBoundingClientRect().height > 0 && e.getBoundingClientRect().width > 0)
      .map((e) => {
        const r = e.getBoundingClientRect();
        return {
          text: e.innerText,
          piAlert: e.hasAttribute("data-pi-browser-alert"),
          top: r.top,
          bottom: r.bottom,
          belowHeader: r.top >= header.bottom - 1,
          inFirstViewport: r.top >= header.bottom - 1 && r.bottom <= (nav && nav.height > 0 ? nav.top : window.innerHeight),
        };
      });
  });
}

for (const route of ["/", "/portfolio"]) {
  await run("non-Pi browser: Sign in on " + route + " shows one Open in Pi Browser alert within 1s, in the first viewport", async () => {
    const { ctx, page } = await openPage();
    try {
      await page.goto(BASE + route);
      await page.waitForTimeout(800);
      assert.equal((await visibleAlerts(page)).length, 0, "no alert before sign-in is attempted");
      if (route === "/") {
        const count = await page.getByRole("button", { name: "Sign in with Pi" }).count();
        assert.equal(count, 1, "exactly one Sign in with Pi control on /");
      }
      const t = Date.now();
      await page.locator("header button").first().tap();
      await page.locator("[data-pi-browser-alert]").waitFor({ state: "visible", timeout: 1000 });
      const elapsed = Date.now() - t;
      assert.ok(elapsed < 1000, "alert appeared after " + elapsed + "ms");
      const alerts = await visibleAlerts(page);
      assert.equal(alerts.length, 1, "exactly one visible alert: " + JSON.stringify(alerts));
      assert.ok(alerts[0].piAlert);
      assert.match(alerts[0].text, /Open in Pi Browser/);
      assert.ok(alerts[0].inFirstViewport, "alert is visible in the first viewport: " + JSON.stringify(alerts[0]));
      const guidance = await page.evaluate(() => (document.body.innerText.match(/Open PLU-Lumina in the Pi Browser/g) || []).length);
      assert.equal(guidance, 1, "guidance text appears once");
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.equal(overflow, 0, "no horizontal overflow");
    } finally {
      await ctx.close();
    }
  });
}

await run("Pi Browser: a sign-in Pi never answers stops within 10s and shows the alert", async () => {
  const { ctx, page } = await openPage({ userAgent: PI_UA, hangPi: true });
  try {
    await page.goto(BASE + "/portfolio");
    await page.waitForTimeout(800);
    const t = Date.now();
    await page.locator("header button").first().tap();
    await delay(1500);
    assert.equal(await page.locator("header .animate-spin").count(), 1, "still waiting inside Pi Browser after 1.5s");
    assert.equal(await page.locator("[data-pi-browser-alert]").count(), 0, "no alert inside Pi Browser before 3s");
    await page.locator("[data-pi-browser-alert]").waitFor({ state: "visible", timeout: 4000 });
    const alertMs = Date.now() - t;
    assert.ok(alertMs >= 2800 && alertMs <= 4500, "alert appeared after " + alertMs + "ms");
    assert.equal(await page.locator("header .animate-spin").count(), 1, "attempt continues after the alert");
    await page.locator("header button", { hasText: "Retry sign-in" }).waitFor({ state: "visible", timeout: 10000 });
    const elapsed = Date.now() - t;
    assert.ok(elapsed <= 10000, "timed out after " + elapsed + "ms");
    assert.ok(elapsed >= 8000, "did not give up too early: " + elapsed + "ms");
    assert.equal(await page.locator("[data-pi-browser-alert]").count(), 1);
  } finally {
    await ctx.close();
  }
});

await run("home toast disappears after an early sign-out", async () => {
  const { ctx, page } = await openPage({ uid: "qa-demo-user" });
  try {
    await page.goto(BASE + "/");
    await page.locator(".home-toast").waitFor({ state: "visible", timeout: 2000 });
    await page.locator("[data-sign-out]").tap();
    await delay(400);
    assert.equal(await page.locator(".home-toast").count(), 0, "toast is gone after sign-out");
    assert.doesNotMatch(await page.locator("body").innerText(), /Signed in as/);
  } finally {
    await ctx.close();
  }
});

await run("Portfolio load failure shows a friendly alert and a Retry button of at least 44x44", async () => {
  const { ctx, page } = await openPage({ uid: "qa-demo-user" });
  const logs = [];
  page.on("console", (m) => { if (m.type() === "error") logs.push(m.text()); });
  try {
    await page.route("**/api/intel/portfolio", (r) => r.abort("failed"));
    await page.goto(BASE + "/portfolio");
    await page.waitForTimeout(600);
    await page.fill("#port-address", A);
    await page.getByRole("button", { name: "Add wallet" }).tap();
    await page.getByRole("button", { name: "Refresh valuation" }).tap();
    const alert = page.locator("[data-portfolio-error]");
    await alert.waitFor({ state: "visible", timeout: 3000 });
    assert.equal(await alert.getAttribute("role"), "alert");
    const text = await alert.innerText();
    assert.match(text, /couldn't load your portfolio/i);
    assert.doesNotMatch(await page.locator("main").innerText(), /Failed to fetch/);
    const retry = alert.getByRole("button", { name: "Retry" });
    const box = await retry.boundingBox();
    assert.ok(box && box.width >= 44 && box.height >= 44, "Retry is at least 44x44: " + JSON.stringify(box));
    assert.ok(logs.some((l) => /Portfolio load failed/.test(l)), "technical error is logged to the console");
  } finally {
    await ctx.close();
  }
});

await run("Portfolio loading skeleton is aria-busy while loading", async () => {
  const { ctx, page } = await openPage({ uid: "qa-demo-user" });
  let release;
  const held = new Promise((r) => { release = r; });
  try {
    await page.route("**/api/intel/portfolio", async (r) => {
      await held;
      await r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ totalPi: "1.0000000", totalUsd: 0, priceUsd: 0, series: [], sandbox: false, wallets: [] }) });
    });
    await page.goto(BASE + "/portfolio");
    await page.waitForTimeout(600);
    await page.fill("#port-address", A);
    await page.getByRole("button", { name: "Add wallet" }).tap();
    await page.getByRole("button", { name: "Refresh valuation" }).tap();
    await page.locator('main [aria-busy="true"]').waitFor({ state: "visible", timeout: 2000 });
    release();
    await page.waitForTimeout(800);
    assert.equal(await page.locator('main [aria-busy="true"]').count(), 0, "aria-busy is cleared after loading");
  } finally {
    release();
    await ctx.close();
  }
});

await run("invalid Add wallet keeps the typed address and shows an inline error tied to the input", async () => {
  const { ctx, page } = await openPage({ uid: "qa-demo-user" });
  try {
    await page.goto(BASE + "/portfolio");
    await page.waitForTimeout(600);
    await page.fill("#port-address", "GNOTVALID");
    await page.getByRole("button", { name: "Add wallet" }).tap();
    await delay(300);
    const input = page.locator("#port-address");
    assert.equal(await input.inputValue(), "GNOTVALID");
    assert.equal(await input.getAttribute("aria-invalid"), "true");
    const describedBy = (await input.getAttribute("aria-describedby")) || "";
    assert.ok(describedBy.split(/\s+/).includes("port-address-error"), "aria-describedby references the error: " + describedBy);
    const err = page.locator("#port-address-error");
    assert.equal(await err.getAttribute("role"), "alert");
    assert.match(await err.innerText(), /valid Pi wallet address/);
    await input.fill(A);
    await delay(200);
    assert.equal(await page.locator("#port-address-error").count(), 0, "error clears when the user edits");
    await page.getByRole("button", { name: "Add wallet" }).tap();
    await delay(200);
    assert.equal(await input.inputValue(), "", "a valid address is still added and clears the input");
  } finally {
    await ctx.close();
  }
});

await run("Portfolio has a Back to Home link of at least 44px", async () => {
  const { ctx, page } = await openPage();
  try {
    await page.goto(BASE + "/portfolio");
    const back = page.locator("main").getByRole("link", { name: "← Back to Home" });
    await back.waitFor({ state: "visible", timeout: 3000 });
    const box = await back.boundingBox();
    assert.ok(box && box.height >= 44 && box.width >= 44, "back link is at least 44x44: " + JSON.stringify(box));
  } finally {
    await ctx.close();
  }
});

for (const width of [375, 390]) {
  await run("signed-in header at " + width + "px shows PLU-Lumina in full with 0 overflow", async () => {
    const { ctx, page } = await openPage({ width, height: width === 375 ? 812 : 844, uid: "qa-demo-user-with-a-long-name" });
    try {
      await page.goto(BASE + "/");
      await page.waitForTimeout(800);
      const m = await page.evaluate(() => {
        const brand = [...document.querySelectorAll("header a span")].find((s) => s.textContent.trim() === "PLU-Lumina");
        const user = [...document.querySelectorAll("header span")].find((s) => s.textContent.trim() === "qa-demo-user-with-a-long-name");
        const signOut = document.querySelector("[data-sign-out]").getBoundingClientRect();
        const b = brand.getBoundingClientRect();
        return {
          brandWidth: b.width,
          brandScroll: brand.scrollWidth,
          brandClient: brand.clientWidth,
          userTruncated: user ? user.scrollWidth > user.clientWidth : null,
          userStyle: user ? getComputedStyle(user).textOverflow : null,
          signOut: { w: signOut.width, h: signOut.height },
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      });
      assert.ok(m.brandWidth > 90, "brand has width: " + JSON.stringify(m));
      assert.ok(m.brandScroll <= m.brandClient + 1, "brand is not clipped: " + JSON.stringify(m));
      assert.equal(m.userTruncated, true, "username is truncated instead: " + JSON.stringify(m));
      assert.equal(m.userStyle, "ellipsis");
      assert.ok(m.signOut.w >= 44 && m.signOut.h >= 44, "Sign out keeps a 44px tap target");
      assert.equal(m.overflow, 0);
    } finally {
      await ctx.close();
    }
  });
}

const SDK_URL = "https://sdk.minepi.com/pi-sdk.js";
const SECRET_JWT = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJxYS10ZXN0In0.c2lnbmF0dXJl";
const SECRET_ADDRESS = "GCNCQ6RRVEERQXWGKB3XMRK6VGJRIHGT5UTDAAU6QEU5NL2AHFOJDYLC";

function installMockPi(options) {
  window.__pi = { init: 0, auth: 0, initOptions: [] };
  window.Pi = {
    init(o) {
      window.__pi.init++;
      window.__pi.initOptions.push(o);
      if (window.__pi.init <= options.initFailures) return Promise.reject(new Error("init failed"));
    },
    authenticate() {
      window.__pi.auth++;
      if (options.mode === "hang") return new Promise(() => {});
      if (options.mode === "fail") {
        return Promise.reject(new Error("Auth failed with " + options.jwt + " for " + options.address + " token=" + options.jwt));
      }
      return Promise.resolve({ accessToken: "tok", user: { uid: "u1", username: "pioneer1" } });
    },
  };
}

async function openSdkPage({ mode = "success", initFailures = 0, lazy = false, userAgent } = {}) {
  const { ctx, page } = await openPage({ userAgent });
  const sdk = { ctx, page, mode: lazy ? "block" : "serve", release: null };
  let held = null;
  sdk.hold = () => {
    sdk.mode = "hold";
    held = new Promise((resolve) => { sdk.release = resolve; });
  };
  const options = { mode, initFailures, jwt: SECRET_JWT, address: SECRET_ADDRESS };
  const body = "(" + installMockPi.toString() + ")(" + JSON.stringify(options) + ");";
  await ctx.route(SDK_URL, async (route) => {
    if (sdk.mode === "hold") await held;
    if (sdk.mode === "block") return route.abort("failed");
    try {
      await route.fulfill({ status: 200, contentType: "application/javascript", body });
    } catch {
      // The context may close while a held route is pending.
    }
  });
  for (const p of ["**/api/pi/auth/v1/login", "**/api/v1/auth/pi"]) {
    await ctx.route(p, (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ jwt: "j", uid: "u1", username: "pioneer1" }) }));
  }
  return sdk;
}

async function expectSignedIn(page) {
  await page.locator("[data-sign-out]").waitFor({ state: "visible", timeout: 4000 });
  assert.equal(await page.locator("[data-pi-browser-alert]").count(), 0, "alert disappears after successful sign-in");
}

await run("unknown host still calls Pi.authenticate", async () => {
  const { ctx, page } = await openSdkPage();
  try {
    await page.goto(BASE + "/");
    await page.waitForFunction(() => window.__pi && window.__pi.init > 0);
    assert.equal(await page.evaluate(() => /PiBrowser/i.test(navigator.userAgent)), false);
    const signIn = page.getByRole("button", { name: "Sign in with Pi", exact: true });
    assert.equal(await signIn.count(), 1);
    assert.equal((await page.locator("header button").first().innerText()).trim(), "Sign in with Pi");
    await page.locator("header button").first().tap();
    await expectSignedIn(page);
    const pi = await page.evaluate(() => window.__pi);
    assert.equal(pi.auth, 1);
    assert.deepEqual(pi.initOptions, [{ version: "2.0" }]);
  } finally {
    await ctx.close();
  }
});

await run("first tap while the Pi SDK is not loaded yet lazy-loads it and succeeds", async () => {
  const sdk = await openSdkPage({ lazy: true });
  const { ctx, page } = sdk;
  try {
    await page.goto(BASE + "/");
    await page.locator("header button").first().waitFor({ state: "visible" });
    await delay(400);
    assert.equal(await page.evaluate(() => Boolean(window.Pi)), false);
    sdk.hold();
    await page.locator("header button").first().tap();
    await page.locator("[data-pi-browser-alert]").waitFor({ state: "visible", timeout: 1000 });
    assert.equal(await page.evaluate(() => Boolean(window.Pi)), false);
    assert.equal(await page.locator("header button").first().innerText(), "Signing in…");
    sdk.mode = "serve";
    sdk.release();
    await expectSignedIn(page);
    const pi = await page.evaluate(() => window.__pi);
    assert.equal(pi.init, 1);
    assert.equal(pi.auth, 1);
  } finally {
    sdk.release?.();
    await ctx.close();
  }
});

await run("retry after a Pi init failure succeeds", async () => {
  // Init fails on page load and on the first tap; the next tap must initialize again.
  const { ctx, page } = await openSdkPage({ initFailures: 2 });
  try {
    await page.goto(BASE + "/portfolio");
    await page.waitForFunction(() => window.__pi && window.__pi.init === 1);
    await delay(200);
    await page.locator("header button").first().tap();
    await page.locator("header button", { hasText: "Retry sign-in" }).waitFor({ state: "visible", timeout: 4000 });
    assert.equal(await page.evaluate(() => window.__pi.init), 2);
    assert.equal(await page.evaluate(() => window.__pi.auth), 0);
    await page.locator("header button").first().tap();
    await expectSignedIn(page);
    const pi = await page.evaluate(() => window.__pi);
    assert.equal(pi.init, 3);
    assert.equal(pi.auth, 1);
  } finally {
    await ctx.close();
  }
});

await run("outside Pi Browser the alert appears in under 1s while authentication continues", async () => {
  const { ctx, page } = await openSdkPage({ mode: "hang" });
  try {
    await page.goto(BASE + "/");
    await page.waitForFunction(() => window.__pi && window.__pi.init > 0);
    assert.equal(await page.locator("[data-pi-browser-alert]").count(), 0);
    const t = Date.now();
    await page.locator("header button").first().tap();
    const alert = page.locator("[data-pi-browser-alert]");
    await alert.waitFor({ state: "visible", timeout: 1000 });
    assert.ok(Date.now() - t < 1000, "alert appeared after " + (Date.now() - t) + "ms");
    await page.waitForFunction(() => window.__pi.auth === 1);
    assert.equal(await alert.count(), 1);
    assert.match(await alert.innerText(), /Open in Pi Browser to sign in/);
    assert.equal(await page.locator("header button").first().innerText(), "Signing in…");
  } finally {
    await ctx.close();
  }
});

await run("sign-in fails immediately when the Pi SDK script itself fails to load", async () => {
  const { ctx, page } = await openSdkPage({ lazy: true });
  try {
    await page.goto(BASE + "/portfolio");
    await page.locator("header button").first().waitFor({ state: "visible" });
    await delay(400);
    const t = Date.now();
    await page.locator("header button").first().tap();
    await page.locator("header button", { hasText: "Retry sign-in" }).waitFor({ state: "visible", timeout: 2000 });
    assert.ok(Date.now() - t < 2000);
    assert.equal(await page.locator("[data-pi-browser-alert]").count(), 1);
  } finally {
    await ctx.close();
  }
});

await run("failed Pi authentication logs no tokens or wallet addresses", async () => {
  const { ctx, page } = await openSdkPage({ mode: "fail" });
  try {
    await ctx.addInitScript(() => {
      window.__logs = [];
      const serialize = (v) => {
        if (v instanceof Error) return JSON.stringify({ name: v.name, message: v.message, stack: v.stack, ...v });
        try { return typeof v === "string" ? v : JSON.stringify(v); } catch { return String(v); }
      };
      for (const level of ["log", "info", "warn", "error", "debug"]) {
        const original = console[level].bind(console);
        console[level] = (...args) => {
          window.__logs.push(args.map(serialize).join(" "));
          original(...args);
        };
      }
    });
    const browserLogs = [];
    page.on("console", (m) => browserLogs.push(m.text()));
    await page.goto(BASE + "/portfolio");
    await page.waitForFunction(() => window.__pi && window.__pi.init > 0);
    await page.locator("header button").first().tap();
    await page.locator("header button", { hasText: "Retry sign-in" }).waitFor({ state: "visible", timeout: 4000 });
    await delay(200);
    const output = [...(await page.evaluate(() => window.__logs)), ...browserLogs].join("\n");
    assert.match(output, /\[Lumina\] Pi authentication failed/);
    assert.match(output, /\[REDACTED\]/);
    for (const part of SECRET_JWT.split(".")) assert.ok(!output.includes(part), "console output contains the JWT");
    assert.ok(!output.includes(SECRET_ADDRESS), "console output contains the wallet address");
  } finally {
    await ctx.close();
  }
});

for (const [width, height] of [[390, 844], [375, 812]]) {
  await run("home toast covers no content card at " + width + "x" + height, async () => {
    const { ctx, page } = await openPage({ width, height, uid: "qa-demo-user" });
    try {
      await page.goto(BASE + "/");
      await page.locator(".home-toast").waitFor({ state: "visible", timeout: 3000 });
      const m = await page.evaluate(() => {
        const toast = document.querySelector(".home-toast");
        const t = toast.getBoundingClientRect();
        const header = document.querySelector("header").getBoundingClientRect();
        const overlap = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
        const content = [...document.querySelectorAll(".home-field section, .home-field ul > li, .home-field a, .home-field button, .home-field [data-state]")]
          .filter((el) => el !== toast && !toast.contains(el));
        const cards = [...document.querySelectorAll('.home-field section[aria-label="Tools"] ul > li')];
        const covered = content.filter((el) => overlap(t, el.getBoundingClientRect())).map((el) => el.textContent.trim().slice(0, 60));
        const hits = [];
        for (const fx of [0.1, 0.5, 0.9]) {
          for (const fy of [0.1, 0.5, 0.9]) {
            const x = t.left + t.width * fx, y = t.top + t.height * fy;
            for (const el of document.elementsFromPoint(x, y)) {
              if (content.includes(el)) hits.push(el.textContent.trim().slice(0, 60));
            }
          }
        }
        const blockedCards = [];
        const nav = document.querySelector('nav[aria-label="Phone navigation"]').getBoundingClientRect();
        for (const card of cards) {
          const r = card.getBoundingClientRect();
          const y = r.top + Math.min(r.height / 2, 30);
          if (y < header.bottom || y >= nav.top) continue;
          const hit = document.elementFromPoint(r.left + r.width / 2, y);
          if (hit && toast.contains(hit)) blockedCards.push(card.textContent.trim().slice(0, 60));
        }
        return {
          cards: cards.length,
          clearsHeader: t.top >= header.bottom - 1,
          covered,
          hits,
          blockedCards,
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      });
      assert.ok(m.cards > 0, "home page has tool cards");
      assert.ok(m.clearsHeader, "toast clears the sticky header");
      assert.deepEqual(m.covered, [], "toast overlaps content");
      assert.deepEqual(m.hits, [], "content is underneath the toast");
      assert.deepEqual(m.blockedCards, [], "toast blocks a content card");
      assert.equal(m.overflow, 0);
      await page.locator(".home-toast").tap();
      await page.locator(".home-toast").waitFor({ state: "detached", timeout: 1500 });
      assert.equal(await page.locator(".home-toast").count(), 0, "tapping the toast dismisses it");
    } finally {
      await ctx.close();
    }
  });
}

await run("home toast auto-dismisses after 3 seconds", async () => {
  const { ctx, page } = await openPage({ uid: "qa-demo-user" });
  try {
    await page.addInitScript(() => {
      const original = Element.prototype.animate;
      Element.prototype.animate = function (...args) {
        if (this.classList.contains("home-toast-slot")) window.__toastClosing = performance.now();
        return original.apply(this, args);
      };
      const observer = new MutationObserver(() => {
        const present = Boolean(document.querySelector(".home-toast"));
        if (present && window.__toastShown === undefined) window.__toastShown = performance.now();
        if (!present && window.__toastShown !== undefined && window.__toastHidden === undefined) window.__toastHidden = performance.now();
      });
      observer.observe(document, { childList: true, subtree: true });
    });
    await page.goto(BASE + "/");
    await page.locator(".home-toast").waitFor({ state: "visible", timeout: 3000 });
    await page.locator(".home-toast").waitFor({ state: "detached", timeout: 4500 });
    const timing = await page.evaluate(() => ({ duration: window.__toastClosing - window.__toastShown, total: window.__toastHidden - window.__toastShown }));
    assert.ok(timing.duration >= 2800 && timing.duration <= 3500, "toast visible for " + timing.duration + "ms");
    assert.ok(timing.total >= timing.duration + 150 && timing.total <= 4000, "toast removed after collapsing: " + timing.total + "ms");
  } finally {
    await ctx.close();
  }
});

const FIXED_GUIDANCE = "Open PLU-Lumina in the Pi Browser, then tap Sign in with Pi. This app never asks for your passphrase.";

async function customAuthPage(rejection) {
  const sdk = await openSdkPage({ userAgent: PI_UA });
  await sdk.ctx.addInitScript((value) => {
    document.addEventListener("DOMContentLoaded", () => {
      const wrap = () => {
        if (!window.Pi) return false;
        window.Pi.authenticate = () => {
          window.__pi.auth++;
          const error = value.kind === "string" ? value.message : Object.assign(new Error(value.message), value);
          return Promise.reject(error);
        };
        return true;
      };
      wrap();
    });
  }, rejection);
  return sdk;
}

for (const kind of ["error", "string", "forged-code"]) {
  await run("raw sign-in error stays out of the alert and DOM (" + kind + ")", async () => {
    const raw = "sign-in failed token=abc.def.ghi " + SECRET_ADDRESS;
    const rejection = { kind, message: raw, ...(kind === "forged-code" ? { code: "PI_LOGIN_FAILED" } : {}) };
    const { ctx, page } = await customAuthPage(rejection);
    try {
      await page.goto(BASE + "/");
      await page.waitForFunction(() => window.__pi && window.__pi.init > 0);
      await page.locator("header button").first().tap();
      await page.locator("header button", { hasText: "Retry sign-in" }).waitFor({ state: "visible", timeout: 4000 });
      assert.equal(await page.evaluate(() => window.__pi.auth), 1);
      const alert = await page.locator("[data-pi-browser-alert]").innerText();
      assert.ok(alert.includes(FIXED_GUIDANCE));
      assert.doesNotMatch(alert, /Pi sign-in didn't finish/);
      const dom = await page.content();
      for (const part of [raw, "sign-in failed", "token=", "abc.def.ghi", SECRET_ADDRESS]) {
        assert.ok(!alert.includes(part), "alert contains raw error text");
        assert.ok(!dom.includes(part), "DOM contains raw error text");
      }
    } finally {
      await ctx.close();
    }
  });
}

await run("failed server sign-in shows the fixed application message without the server error", async () => {
  const { ctx, page } = await openSdkPage();
  try {
    for (const p of ["**/api/pi/auth/v1/login", "**/api/v1/auth/pi"]) {
      await ctx.route(p, (r) => r.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: "sign-in failed token=server-secret" }) }));
    }
    await page.goto(BASE + "/");
    await page.locator("header button").first().tap();
    await page.locator("header button", { hasText: "Retry sign-in" }).waitFor({ state: "visible", timeout: 4000 });
    const alert = await page.locator("[data-pi-browser-alert]").innerText();
    assert.match(alert, /Pi sign-in didn't finish\. You can keep working as a guest and try again\./);
    assert.ok(alert.includes(FIXED_GUIDANCE));
    assert.ok(!(await page.content()).includes("server-secret"));
  } finally {
    await ctx.close();
  }
});

await run("retry sign-in accessible name matches its visible text and is described by the alert", async () => {
  const { ctx, page } = await openSdkPage({ mode: "fail" });
  try {
    await page.goto(BASE + "/");
    const initial = page.getByRole("button", { name: "Sign in with Pi", exact: true });
    await initial.waitFor();
    await initial.tap();
    const retry = page.locator("header button").first();
    await page.locator("header button", { hasText: "Retry sign-in" }).waitFor({ state: "visible", timeout: 4000 });
    const visible = (await retry.innerText()).trim();
    const cdp = await ctx.newCDPSession(page);
    const { root } = await cdp.send("DOM.getDocument");
    const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: "header button" });
    const { nodes } = await cdp.send("Accessibility.getPartialAXTree", { nodeId, fetchRelatives: false });
    const name = nodes[0]?.name?.value || "";
    assert.equal(visible, "Retry sign-in");
    assert.ok(name.includes(visible), "accessible name " + JSON.stringify(name) + " must contain " + JSON.stringify(visible));
    assert.equal(await page.getByRole("button", { name: "Retry sign-in", exact: true }).count(), 1);
    const id = await retry.getAttribute("aria-describedby");
    assert.ok(id, "retry button has aria-describedby");
    assert.equal(await page.locator("[data-pi-browser-alert]").getAttribute("id"), id);
    assert.ok((nodes[0]?.description?.value || "").includes(FIXED_GUIDANCE), "accessible description includes the guidance");
  } finally {
    await ctx.close();
  }
});

const LONG_USERNAME = "W".repeat(60);
await run("home toast wraps a 60-character unbroken username inside the 375px viewport", async () => {
  assert.equal(LONG_USERNAME.length, 60);
  const { ctx, page } = await openPage({ width: 375, height: 812, uid: LONG_USERNAME });
  try {
    await page.goto(BASE + "/");
    await page.locator(".home-toast").waitFor({ state: "visible", timeout: 3000 });
    const m = await page.evaluate(() => {
      const toast = document.querySelector(".home-toast");
      const t = toast.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(toast);
      return {
        text: toast.textContent,
        width: document.documentElement.clientWidth,
        left: t.left, right: t.right,
        scrollWidth: toast.scrollWidth, clientWidth: toast.clientWidth,
        overflowWrap: getComputedStyle(toast).overflowWrap,
        rects: [...range.getClientRects()].map((r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom })),
      };
    });
    assert.ok(m.text.includes(LONG_USERNAME));
    assert.equal(m.width, 375);
    assert.equal(m.overflowWrap, "anywhere");
    assert.ok(m.left >= 0 && m.right <= m.width, JSON.stringify(m));
    assert.ok(m.scrollWidth <= m.clientWidth + 1, "toast text does not overflow its box: " + JSON.stringify(m));
    assert.ok(m.rects.length > 1, "long text wraps onto multiple lines");
    for (const r of m.rects) {
      assert.ok(r.left >= 0 && r.left >= m.left && r.right <= m.right && r.right <= m.width, "text stays inside the toast and viewport: " + JSON.stringify({ r, m }));
    }
  } finally {
    await ctx.close();
  }
});

await run("signed-in header at 375px keeps Sign out on one line and truncates the username", async () => {
  const { ctx, page } = await openPage({ width: 375, height: 812, uid: LONG_USERNAME });
  try {
    await page.goto(BASE + "/");
    await page.locator("[data-sign-out]").waitFor({ state: "visible" });
    await delay(400);
    const m = await page.evaluate(() => {
      const button = document.querySelector("[data-sign-out]");
      const range = document.createRange();
      range.selectNodeContents(button);
      const user = [...document.querySelectorAll("header span")].find((s) => s.children.length === 0 && s.textContent.length === 60);
      const brand = [...document.querySelectorAll("header a span")].find((s) => s.textContent.trim() === "PLU-Lumina");
      const box = (e) => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
      return {
        button: box(button), user: box(user), badge: box(user.parentElement), brand: box(brand),
        lines: [...range.getClientRects()].filter((r) => r.width > 0).length,
        userTruncated: user.scrollWidth > user.clientWidth,
        brandClipped: brand.scrollWidth > brand.clientWidth + 1,
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    assert.equal(m.lines, 1, "Sign out is one line: " + JSON.stringify(m));
    assert.ok(m.button.width >= 44 && m.button.height >= 44, JSON.stringify(m));
    assert.ok(m.button.left >= m.badge.right - 1 && m.badge.left >= m.brand.right - 1, "header items do not overlap: " + JSON.stringify(m));
    assert.ok(m.brand.left >= 0 && m.button.right <= 375, JSON.stringify(m));
    assert.equal(m.userTruncated, true);
    assert.equal(m.brandClipped, false);
    assert.equal(m.overflow, 0);
  } finally {
    await ctx.close();
  }
});

async function signInControls(page) {
  return page.evaluate(() => [...document.querySelectorAll('button, a, [role="button"], input[type="submit"]')]
    .filter((el) => [el.textContent, el.getAttribute("aria-label"), el.getAttribute("value")]
      .some((v) => (v || "").replace(/\s+/g, " ").trim() === "Sign in with Pi" || (v || "").replace(/\s+/g, " ").trim() === "Retry sign-in"))
    .map((el) => ({ header: Boolean(el.closest("header")), visible: el.getClientRects().length > 0 })));
}

await run("every signed-out route has exactly one Sign in with Pi control", async () => {
  const { readFileSync } = await import("node:fs");
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  const routes = [...app.matchAll(/<Route\s+path="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(routes.includes("/") && routes.includes("/support") && routes.includes("/pro"));
  routes.push("/this-route-does-not-exist-xyz");
  const { ctx, page } = await openPage({ width: 375, height: 812 });
  try {
    const check = async (label) => {
      assert.deepEqual(await signInControls(page), [{ header: true, visible: true }], label);
      assert.equal(await page.getByRole("button", { name: "Sign in with Pi", exact: true }).count(), 1, label);
    };
    for (const route of routes) {
      await page.goto(BASE + route);
      await page.locator("header button").first().waitFor({ state: "visible" });
      await page.locator("main").waitFor({ state: "visible" });
      await check(route + " on load");
      await delay(400);
      await check(route + " after settling");
      if (route === "/support") {
        for (const tab of ["Public Board", "Submit", "My Tickets"]) {
          await page.getByRole("tab", { name: tab, exact: true }).tap();
          await check(route + " tab " + tab);
        }
      }
    }
    // Client-side navigation must not leave a previous route's control behind.
    await page.goto(BASE + "/");
    await page.locator("header button").first().waitFor();
    for (const route of routes) {
      await page.evaluate((r) => { history.pushState(null, "", r); dispatchEvent(new PopStateEvent("popstate")); }, route);
      await delay(100);
      await check(route + " after client-side navigation");
    }
  } finally {
    await ctx.close();
  }
});

for (const reducedMotion of ["no-preference", "reduce"]) {
  for (const trigger of ["tap", "timeout"]) {
    await run("home toast " + trigger + " dismissal " + (reducedMotion === "reduce" ? "is immediate with reduced motion" : "collapses inline over 200ms"), async () => {
      const { ctx, page } = await openPage({ width: 375, height: 812, uid: "qa-demo-user" });
      try {
        await page.emulateMedia({ reducedMotion });
        await page.goto(BASE + "/");
        await page.locator(".home-toast").waitFor({ state: "visible", timeout: 3000 });
        await page.evaluate(() => {
          const slot = document.querySelector(".home-toast-slot");
          const next = slot.nextElementSibling;
          window.__collapse = { samples: [], start: performance.now(), animations: [], positions: [] };
          const state = window.__collapse;
          const startAnimations = () => {
            for (const a of document.getAnimations()) {
              const target = a.effect && a.effect.target;
              if (target && (target === slot || slot.contains(target))) {
                const d = a.effect.getTiming().duration;
                if (!state.animations.includes(d)) state.animations.push(d);
              }
            }
          };
          new MutationObserver(startAnimations).observe(document.body, { childList: true, subtree: true, attributes: true });
          const sample = () => {
            startAnimations();
            const present = slot.isConnected;
            const rect = slot.getBoundingClientRect();
            state.samples.push({ time: performance.now(), present, height: present ? rect.height : 0, next: next.getBoundingClientRect().top });
            if (present) state.positions.push(getComputedStyle(slot).position);
            if (present && performance.now() - state.start < 5000) requestAnimationFrame(sample);
          };
          sample();
        });
        // Record the instant the collapse starts from the animation itself.
        await page.evaluate(() => {
          const original = Element.prototype.animate;
          Element.prototype.animate = function (...args) {
            if (this.classList.contains("home-toast-slot")) {
              window.__collapse.requested = args[1]?.duration;
              window.__collapse.started = performance.now();
            }
            return original.apply(this, args);
          };
          new MutationObserver(() => {
            if (!document.querySelector(".home-toast-slot") && window.__collapse.ended === undefined) window.__collapse.ended = performance.now();
          }).observe(document.body, { childList: true, subtree: true });
        });
        if (trigger === "tap") await page.locator(".home-toast").tap();
        await page.locator(".home-toast-slot").waitFor({ state: "detached", timeout: 4500 });
        await delay(50);
        const s = await page.evaluate(() => window.__collapse);
        const first = s.samples[0];
        const last = s.samples.at(-1);
        const intermediate = s.samples.filter((x) => x.present && x.height > 1 && x.height < first.height - 1);
        assert.ok(s.positions.every((p) => p === "relative"), "toast remains inline: " + JSON.stringify(s.positions));
        if (reducedMotion === "reduce") {
          assert.deepEqual(s.animations, []);
          assert.equal(s.requested, undefined);
          assert.deepEqual(intermediate, []);
          assert.equal(last.present, false);
        } else {
          assert.equal(s.requested, 200);
          assert.ok(s.animations.includes(200), "collapse animation ran: " + JSON.stringify(s));
          assert.ok(intermediate.length > 0, "height passes through intermediate values: " + JSON.stringify(s));
          const elapsed = s.ended - s.started;
          assert.ok(elapsed >= 150 && elapsed <= 1000, "collapse took " + elapsed + "ms");
          for (let i = 1; i < s.samples.length; i++) {
            assert.ok(s.samples[i].height <= s.samples[i - 1].height + 1, "height decreases without jumping back");
          }
        }
        assert.ok(first.next - last.next >= first.height - 2, "content below moves up by the toast's space: " + JSON.stringify({ first, last }));
      } finally {
        await ctx.close();
      }
    });
  }
}

await browser.close();
if (server) server.close();
console.log("# " + passed + " passed, " + failed + " failed");
process.exit(failed ? 1 : 0);
