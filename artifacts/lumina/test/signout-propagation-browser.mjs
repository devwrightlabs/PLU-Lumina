// Browser tests: a sign-out in a tab whose localStorage is blocked still reaches other tabs,
// is saved once storage recovers, never wipes a newer sign-in, and shows a notice when it cannot spread.
// Run after building the app:
//   node artifacts/lumina/test/signout-propagation-browser.mjs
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
  const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json" };
  const ASSETS = {
    async fetch(req) {
      const u = new URL(req.url);
      const f = path.join(DIST, decodeURIComponent(u.pathname));
      if (f.startsWith(DIST) && fs.existsSync(f) && fs.statSync(f).isFile()) {
        return new Response(fs.readFileSync(f), { headers: { "content-type": types[path.extname(f)] || "application/octet-stream" } });
      }
      return new Response("not found", { status: 404 });
    },
  };
  server = createServer(async (req, res) => {
    try {
      const url = "http://127.0.0.1" + req.url;
      if (req.url.startsWith("/api/")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end("{}");
        return;
      }
      const r = await worker.fetch(new Request(url, { method: req.method, headers: req.headers }), { ASSETS });
      res.writeHead(r.status, Object.fromEntries(r.headers));
      res.end(Buffer.from(await r.arrayBuffer()));
    } catch (e) {
      res.writeHead(500);
      res.end(String(e));
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  BASE = "http://127.0.0.1:" + server.address().port;
}

const session = (uid) =>
  JSON.stringify({ state: { piSession: { status: "connected", user: { uid, username: uid, walletAddress: null }, luminaJwt: "jwt-" + uid, message: null } }, version: 0 });

// Blocks localStorage only (sessionStorage keeps working), switchable per tab and kept across reloads.
const blockScript = () => {
  const real = window.localStorage;
  const orig = { getItem: Storage.prototype.getItem, setItem: Storage.prototype.setItem, removeItem: Storage.prototype.removeItem };
  try {
    window.__block = sessionStorage.getItem("__test-block") === "1";
  } catch {
    window.__block = false;
  }
  window.__setBlock = (on) => {
    window.__block = on;
    try {
      sessionStorage.setItem("__test-block", on ? "1" : "0");
    } catch {}
  };
  window.__native = {
    get: (k) => orig.getItem.call(real, k),
    set: (k, v) => orig.setItem.call(real, k, v),
    status: () => {
      try {
        return JSON.parse(orig.getItem.call(real, "lumina-state") || "null")?.state?.piSession?.status ?? null;
      } catch {
        return "invalid";
      }
    },
    session: () => {
      try {
        return JSON.parse(orig.getItem.call(real, "lumina-state") || "null")?.state?.piSession ?? null;
      } catch {
        return null;
      }
    },
  };
  const desc = Object.getOwnPropertyDescriptor(window, "localStorage") || Object.getOwnPropertyDescriptor(Window.prototype, "localStorage");
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    get() {
      if (window.__block) throw new DOMException("Storage blocked for test", "SecurityError");
      return real;
    },
  });
  void desc;
};

let browser;
let passed = 0;
let failed = 0;

async function openContext(viewport, { noBroadcast = false } = {}) {
  const ctx = await browser.newContext({ viewport, isMobile: true, hasTouch: true });
  await ctx.addInitScript(blockScript);
  if (noBroadcast) {
    await ctx.addInitScript(() => {
      Object.defineProperty(window, "BroadcastChannel", { configurable: true, value: undefined });
    });
  }
  await ctx.route("https://sdk.minepi.com/**", (r) =>
    r.fulfill({ status: 200, contentType: "application/javascript", body: 'window.Pi={init(){},authenticate(){return Promise.resolve({accessToken:"t",user:{uid:"fresh-user",username:"fresh-user"}});}};' }),
  );
  await ctx.route("**/api/**", (r) => {
    const p = new URL(r.request().url()).pathname;
    if (p === "/api/pi/auth/v1/login" || p === "/api/v1/auth/pi") {
      return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ jwt: "fresh-jwt", uid: "fresh-user", username: "fresh-user" }) });
    }
    return r.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });
  const init = await ctx.newPage();
  await init.goto(BASE + "/robots.txt");
  await init.evaluate((s) => localStorage.setItem("lumina-state", s), session("same-user"));
  await init.close();
  return ctx;
}

async function openTab(ctx) {
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  await page.goto(BASE + "/portfolio");
  await page.locator("main h1").first().waitFor();
  await page.locator("[data-sign-out]").waitFor();
  return page;
}

const signedIn = async (page) => (await page.locator("[data-sign-out]").count()) > 0;
const block = (page, on) => page.evaluate((v) => window.__setBlock(v), on);
const wake = async (page) => {
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  });
  await page.waitForTimeout(250);
};
async function waitFor(fn, label, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("timed out: " + label);
}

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

const VIEWPORTS = [{ width: 390, height: 844 }, { width: 375, height: 812 }, { width: 430, height: 932 }];

try {
  await startServer();
  const chromium = await loadChromium();
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome" });

  for (const vp of VIEWPORTS) {
    await run(`B blocked, signs out; A signs out through BroadcastChannel; B stays signed out after recovery and reload (${vp.width}x${vp.height})`, async () => {
      const ctx = await openContext(vp);
      try {
        const a = await openTab(ctx);
        const b = await openTab(ctx);
        await block(b, true);
        await b.locator("[data-sign-out]").click();
        await waitFor(async () => !(await signedIn(b)), "B signs out locally");
        await waitFor(async () => !(await signedIn(a)), "A signs out through the broadcast");
        assert.equal(await b.locator("[data-signout-local-only]").count(), 0, "no notice when the broadcast is available");
        // A may already have saved the signed-out state itself after receiving the broadcast.
        await block(b, false);
        await wake(b);
        await waitFor(async () => (await b.evaluate(() => window.__native.status())) !== "connected", "pending sign-out written after recovery");
        assert.ok(await b.evaluate(() => window.__native.get("lumina-signout-marker")), "sign-out marker written after recovery");
        await b.reload();
        await b.locator("main h1").first().waitFor();
        await b.waitForTimeout(500);
        assert.equal(await signedIn(b), false, "B must stay signed out after recovery and reload");
        assert.equal(await signedIn(a), false, "A stays signed out");
        assert.deepEqual([...a.errors, ...b.errors], []);
      } finally {
        await ctx.close();
      }
    });
  }

  await run("only tab B open, B blocked, signs out, closes nothing; after recovery and reload B stays signed out", async () => {
    const ctx = await openContext(VIEWPORTS[0]);
    try {
      const b = await openTab(ctx);
      await block(b, true);
      await b.locator("[data-sign-out]").click();
      await waitFor(async () => !(await signedIn(b)), "B signs out locally");
      assert.equal(await b.evaluate(() => window.__native.status()), "connected", "precondition: blocked sign-out did not reach real storage");
      assert.ok(await b.evaluate(() => sessionStorage.getItem("lumina-pending-signout")), "pending sign-out recorded in sessionStorage");
      await block(b, false);
      // Reload straight away, without a focus event, so startup must apply the pending sign-out.
      await b.reload();
      await b.locator("main h1").first().waitFor();
      await b.waitForTimeout(500);
      assert.equal(await signedIn(b), false, "B must stay signed out after recovery and reload");
      assert.notEqual(await b.evaluate(() => window.__native.status()), "connected", "old session removed from real storage");
      assert.deepEqual(b.errors, []);
    } finally {
      await ctx.close();
    }
  });

  await run("a newer sign-in in A after B's pending sign-out is not wiped", async () => {
    const ctx = await openContext(VIEWPORTS[0]);
    try {
      const a = await openTab(ctx);
      const b = await openTab(ctx);
      await block(b, true);
      await b.locator("[data-sign-out]").click();
      await waitFor(async () => !(await signedIn(a)), "A signs out through the broadcast");
      // A signs in again as a different, newer session while B is still blocked.
      await a.evaluate(() => {
        localStorage.setItem(
          "lumina-state",
          JSON.stringify({ state: { piSession: { status: "connected", user: { uid: "fresh-user", username: "fresh-user", walletAddress: null }, luminaJwt: "fresh-jwt", message: null, sessionId: "newer-session", signedInAt: Date.now() + 1000 } }, version: 0 }),
        );
      });
      await a.reload();
      await a.locator("[data-sign-out]").waitFor();
      await block(b, false);
      await wake(b);
      await b.waitForTimeout(300);
      const stored = await b.evaluate(() => window.__native.session());
      assert.equal(stored?.status, "connected", "newer session must stay in storage: " + JSON.stringify(stored));
      assert.equal(stored?.sessionId, "newer-session", "newer session id must be unchanged");
      await b.reload();
      await b.locator("main h1").first().waitFor();
      await b.waitForTimeout(500);
      assert.equal((await b.evaluate(() => window.__native.session()))?.sessionId, "newer-session", "reload must not wipe the newer session");
      assert.equal(await signedIn(a), true, "A stays signed in with the newer session");
      assert.deepEqual([...a.errors, ...b.errors], []);
    } finally {
      await ctx.close();
    }
  });

  for (const vp of VIEWPORTS.slice(0, 2)) {
  await run(`notice shows when storage is blocked and BroadcastChannel is unavailable (${vp.width}x${vp.height})`, async () => {
    const ctx = await openContext(vp, { noBroadcast: true });
    try {
      const b = await openTab(ctx);
      const headerBefore = await b.locator("header.lumina-header").boundingBox();
      await block(b, true);
      await b.locator("[data-sign-out]").click();
      const notice = b.locator("[data-signout-local-only]");
      await notice.waitFor({ timeout: 4000 });
      assert.equal(await notice.getAttribute("role"), "status");
      assert.match(await notice.innerText(), /Signed out here\. Other open tabs may still be signed in until storage is available\./);
      assert.equal(await signedIn(b), false);

      const screenshot = "/tmp/signout-local-only-notice-" + vp.width + ".png";
      const checkLayout = async (route) => {
        await notice.waitFor({ state: "visible", timeout: 4000 });
        const layout = await b.evaluate(() => {
          const notice = document.querySelector("[data-signout-local-only]");
          const header = document.querySelector("header.lumina-header");
          const n = notice.getBoundingClientRect();
          const h = header.getBoundingClientRect();
          const overlap = (a, c) => a.left < c.right && a.right > c.left && a.top < c.bottom && a.bottom > c.top;
          const content = [...document.querySelectorAll("#main, #main *, footer.lumina-footer, footer.lumina-footer *")]
            .filter((el) => {
              // Clipped decorative glows are not content cards.
              if (el.parentElement?.closest('[aria-hidden="true"].pointer-events-none')) return false;
              const r = el.getBoundingClientRect();
              return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
            });
          const covered = content.filter((el) => overlap(n, el.getBoundingClientRect()))
            .map((el) => el.tagName.toLowerCase() + ": " + el.textContent.trim().slice(0, 60));
          return {
            top: n.top, bottom: n.bottom, left: n.left, right: n.right,
            headerTop: h.top, headerBottom: h.bottom,
            position: getComputedStyle(notice).position,
            followsHeader: Boolean(header.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING),
            precedesMain: Boolean(document.getElementById("main").compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_PRECEDING),
            contentCount: content.length,
            covered,
            width: window.innerWidth,
          };
        });
        const details = route + ": " + JSON.stringify(layout);
        assert.ok(layout.contentCount > 0, details);
        assert.ok(layout.top >= layout.headerBottom, "notice must be at or below the header bottom; " + details);
        assert.ok(layout.followsHeader && layout.precedesMain, "notice must sit between the header and main content; " + details);
        assert.ok(!["fixed", "absolute"].includes(layout.position), "notice must be in page flow; " + details);
        assert.deepEqual(layout.covered, [], "notice overlaps content; " + details);
        assert.ok(layout.left >= 0 && layout.right <= layout.width, details);
        return layout;
      };

      const layout = await checkLayout("/portfolio");
      assert.ok(Math.abs(layout.headerTop - headerBefore.y) <= 1, "showing the notice must not move the header");
      await b.screenshot({ path: screenshot });
      if (vp.width === 375) await b.screenshot({ path: process.env.SIGNOUT_NOTICE_SCREENSHOT || "/tmp/signout-local-only-notice.png" });

      for (const route of ["/", "/shield", "/studio", "/support"]) {
        await b.locator(`nav[aria-label="Phone navigation"] a[href="${route}"]`).dispatchEvent("click");
        await b.waitForURL((url) => new URL(url).pathname === route);
        await b.locator("main h1").first().waitFor();
        await b.waitForTimeout(150);
        await checkLayout(route);
      }

      await block(b, false);
      await wake(b);
      await waitFor(async () => (await b.evaluate(() => window.__native.status())) !== "connected", "pending sign-out written after recovery");
      await b.reload();
      await b.locator("main h1").first().waitFor();
      await b.waitForTimeout(500);
      assert.equal(await signedIn(b), false, "B stays signed out after reload");
      assert.deepEqual(b.errors, []);
    } finally {
      await ctx.close();
    }
  });
  }
  for (const noBroadcast of [false, true]) {
    await run("normal sign-out with working storage shows no notice and leaves no pending entry" + (noBroadcast ? " (no BroadcastChannel)" : ""), async () => {
      const ctx = await openContext(VIEWPORTS[0], { noBroadcast });
      try {
        const a = await openTab(ctx);
        const b = await openTab(ctx);
        await b.evaluate(() => {
          window.__noticeShown = 0;
          window.addEventListener("lumina-signout-local-only", () => { window.__noticeShown++; });
        });
        await b.locator("[data-sign-out]").click();
        await waitFor(async () => !(await signedIn(b)), "B signs out");
        await waitFor(async () => !(await signedIn(a)), "A signs out");
        await b.waitForTimeout(200);
        for (const page of [a, b]) {
          assert.equal(await page.locator("[data-signout-local-only]").count(), 0, "no notice");
          assert.equal(await page.evaluate(() => sessionStorage.getItem("lumina-pending-signout")), null, "no pending entry");
        }
        assert.equal(await b.evaluate(() => window.__noticeShown), 0);
        assert.equal(await b.evaluate(() => window.__native.status()), "idle");
        assert.ok(await b.evaluate(() => window.__native.get("lumina-signout-marker")));
        await b.reload();
        await b.locator("main h1").first().waitFor();
        await b.waitForTimeout(300);
        assert.equal(await signedIn(b), false);
        assert.equal(await b.locator("[data-signout-local-only]").count(), 0);
        assert.deepEqual([...a.errors, ...b.errors], []);
      } finally {
        await ctx.close();
      }
    });
  }

  for (const resolution of ["recovery", "sign-in"]) {
    await run("blocked sign-out notice clears after " + (resolution === "recovery" ? "recovery and flush" : "a new sign-in"), async () => {
      const ctx = await openContext(VIEWPORTS[1], { noBroadcast: true });
      try {
        const b = await openTab(ctx);
        await block(b, true);
        await b.locator("[data-sign-out]").click();
        const notice = b.locator("[data-signout-local-only]");
        await notice.waitFor({ timeout: 4000 });
        assert.ok(await b.evaluate(() => sessionStorage.getItem("lumina-pending-signout")), "pending entry recorded");

        if (resolution === "recovery") {
          await wake(b);
          assert.equal(await notice.count(), 1, "notice remains while storage is still blocked");
          assert.ok(await b.evaluate(() => sessionStorage.getItem("lumina-pending-signout")));
          await block(b, false);
          await wake(b);
          await notice.waitFor({ state: "detached", timeout: 4000 });
          assert.equal(await b.evaluate(() => window.__native.status()), "idle");
          assert.ok(await b.evaluate(() => window.__native.get("lumina-signout-marker")));
          assert.equal(await signedIn(b), false);
        } else {
          await b.locator("header").getByRole("button", { name: "Sign in with Pi", exact: true }).click();
          await b.locator("[data-sign-out]").waitFor({ timeout: 10000 });
          await notice.waitFor({ state: "detached", timeout: 4000 });
        }
        assert.equal(await b.evaluate(() => sessionStorage.getItem("lumina-pending-signout")), null, "pending entry cleared");
        await b.waitForTimeout(150);
        await b.screenshot({ path: "/tmp/signout-notice-cleared-" + resolution + ".png" });
        if (resolution === "sign-in") {
          await block(b, false);
          await wake(b);
          assert.equal(await signedIn(b), true, "new sign-in remains");
          assert.equal(await notice.count(), 0);
        }
        assert.deepEqual(b.errors, []);
      } finally {
        await ctx.close();
      }
    });
  }
  await run("blocked-storage cross-tab sign-out shows the notice, and a new sign-in clears it", async () => {
    const ctx = await openContext(VIEWPORTS[0], { noBroadcast: true });
    try {
      const a = await openTab(ctx);
      const b = await openTab(ctx);
      await block(b, true);
      await b.locator("[data-sign-out]").click();
      const notice = b.locator("[data-signout-local-only]");
      await notice.waitFor({ timeout: 4000 });
      assert.equal(await notice.innerText(), "Signed out here. Other open tabs may still be signed in until storage is available.");
      assert.equal(await signedIn(b), false);
      assert.equal(await signedIn(a), true, "A has not received the sign-out");
      assert.ok(await b.evaluate(() => sessionStorage.getItem("lumina-pending-signout")));
      await b.locator("header").getByRole("button", { name: "Sign in with Pi", exact: true }).click();
      await b.locator("[data-sign-out]").waitFor({ timeout: 10000 });
      await notice.waitFor({ state: "detached", timeout: 4000 });
      assert.equal(await b.evaluate(() => sessionStorage.getItem("lumina-pending-signout")), null);
      assert.deepEqual([...a.errors, ...b.errors], []);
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
