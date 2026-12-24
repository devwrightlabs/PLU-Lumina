import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");

const ROOT = "/workspace/plu-lumina-sprint";
const DIST = path.join(ROOT, "artifacts/lumina/dist/public");
const SHOTS = path.join(ROOT, "qa-screenshots");
fs.mkdirSync(SHOTS, { recursive: true });
const API_PORT = 4491, WEB_PORT = 4492;
const MIME = { ".html": "text/html; charset=utf-8", ".js": "application/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".jpg": "image/jpeg", ".txt": "text/plain" };

const api = spawn("pnpm", ["--filter", "@workspace/api-server", "exec", "tsx", "--tsconfig", "tsconfig.json", "src/index.ts"], {
  cwd: ROOT, env: { ...process.env, NODE_ENV: "test", PORT: String(API_PORT), LUMINA_JWT_SECRET: "local-verify-jwt-secret-32-chars-min" }, stdio: "ignore",
});
async function waitApi() {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`http://127.0.0.1:${API_PORT}/healthz`)).ok) return; } catch {} await new Promise((r) => setTimeout(r, 250)); }
  throw new Error("api not up");
}
const web = http.createServer((req, res) => {
  const url = new URL(req.url || "/", "http://x");
  if (url.pathname.startsWith("/api/")) {
    const p = http.request({ hostname: "127.0.0.1", port: API_PORT, path: url.pathname + url.search, method: req.method, headers: req.headers }, (pr) => { res.writeHead(pr.statusCode || 502, pr.headers); pr.pipe(res); });
    req.pipe(p); return;
  }
  let f = path.join(DIST, url.pathname === "/" ? "index.html" : url.pathname);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(DIST, "index.html");
  res.writeHead(200, { "Content-Type": MIME[path.extname(f)] || "application/octet-stream" });
  fs.createReadStream(f).pipe(res);
});
function chrome() {
  for (const c of ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"]) if (fs.existsSync(c)) return c;
  const d = path.join(process.env.HOME || "/root", ".cache/ms-playwright");
  if (fs.existsSync(d)) for (const x of fs.readdirSync(d).sort().reverse()) for (const s of ["chrome-linux/chrome", "chrome-linux64/chrome"]) { const b = path.join(d, x, s); if (fs.existsSync(b)) return b; }
}

let failures = 0, browser;
try {
  await waitApi();
  await new Promise((r) => web.listen(WEB_PORT, "127.0.0.1", r));

  // Direct API checks for Shield format validation
  for (const body of [{ text: "not-a-real-address-qa" }, { address: "not-a-real-address-qa" }, { url: "not-a-real-address-qa" }]) {
    const r = await (await fetch(`http://127.0.0.1:${API_PORT}/api/intel/shield`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
    const ok = r.valid === false && r.findings?.[0]?.level === "invalid" && /Unrecognized address or URL format/.test(r.findings[0].message) && !JSON.stringify(r).includes("No common scam patterns");
    console.log(`[API ${ok ? "PASS" : "FAIL"}] POST /api/intel/shield ${JSON.stringify(body)} -> ${JSON.stringify(r)}`);
    if (!ok) failures++;
  }
  for (const body of [{ text: "Please send me your passphrase to claim airdrop" }, { url: "https://minepi.com" }, { text: "hello there friend" }]) {
    const r = await (await fetch(`http://127.0.0.1:${API_PORT}/api/intel/shield`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
    const ok = r.valid === true;
    console.log(`[API ${ok ? "PASS" : "FAIL"}] valid input still scanned ${JSON.stringify(body)} -> ${JSON.stringify(r.findings)}`);
    if (!ok) failures++;
  }

  browser = await chromium.launch({ executablePath: chrome(), headless: true, args: ["--no-sandbox"] });
  for (const vp of [{ w: 375, h: 812 }, { w: 390, h: 844 }, { w: 430, h: 932 }]) {
    const ctx = await browser.newContext({ viewport: { width: vp.w, height: vp.h } });
    const page = await ctx.newPage();
    const errs = [], perrs = [], bad = [];
    page.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
    page.on("pageerror", (e) => perrs.push(String(e)));
    page.on("response", (r) => { if (r.status() >= 400) bad.push(r.status() + " " + r.url()); });

    // Home bottom clearance
    await page.goto(`http://127.0.0.1:${WEB_PORT}/`, { waitUntil: "networkidle" });
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(400);
    const m = await page.evaluate(() => {
      const bar = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Sign in with Pi" && b.closest(".fixed"));
      const barTop = bar.getBoundingClientRect().top;
      const footer = document.querySelector("footer");
      const items = [...footer.querySelectorAll("a")].map((a) => ({ label: a.textContent.trim(), bottom: a.getBoundingClientRect().bottom }));
      const nav = document.querySelector('nav[aria-label="Phone navigation"]').getBoundingClientRect();
      return { barTop, items, footerClass: footer.className, navTop: nav.top, scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth, atBottom: Math.ceil(window.scrollY + window.innerHeight) >= document.documentElement.scrollHeight - 1 };
    });
    const minClear = Math.min(...m.items.map((i) => m.barTop - i.bottom));
    const okHome = m.items.length === 6 && m.items.every((i) => i.bottom < m.barTop) && minClear >= 24 && m.scrollWidth <= m.innerWidth && m.atBottom;
    if (!okHome) failures++;
    console.log(`[HOME ${vp.w}x${vp.h} ${okHome ? "PASS" : "FAIL"}] fixedBar.top=${m.barTop.toFixed(1)} ` + m.items.map((i) => `${i.label}: bottom=${i.bottom.toFixed(1)} clearance=${(m.barTop - i.bottom).toFixed(1)}px`).join(" | ") + ` minClearance=${minClear.toFixed(1)}px overflow=${m.scrollWidth > m.innerWidth}`);
    if (vp.w !== 430) await page.screenshot({ path: path.join(SHOTS, `home-bottom-${vp.w}.png`) });

    // Shield invalid input in the message box (as QA did)
    await page.goto(`http://127.0.0.1:${WEB_PORT}/shield`, { waitUntil: "networkidle" });
    await page.locator("textarea").first().fill("not-a-real-address-qa");
    await page.getByRole("button", { name: /Check with Lumina Shield/i }).click();
    await page.waitForTimeout(800);
    const bodyText = await page.evaluate(() => document.body.innerText);
    const okShield = bodyText.includes("Unrecognized address or URL format") && !bodyText.includes("No common scam patterns found") && !/\blow:/.test(bodyText);
    if (!okShield) failures++;
    const msg = (bodyText.match(/Unrecognized address or URL format[^\n]*/) || ["(missing)"])[0];
    console.log(`[SHIELD ${vp.w}x${vp.h} ${okShield ? "PASS" : "FAIL"}] shown="${msg}" lowShown=${bodyText.includes("No common scam patterns found")}`);
    if (vp.w === 390) await page.screenshot({ path: path.join(SHOTS, "shield-invalid-390.png"), fullPage: true });

    // Other routes sanity
    for (const route of ["/support", "/pro", "/studio", "/terms"]) {
      await page.goto(`http://127.0.0.1:${WEB_PORT}${route}`, { waitUntil: "networkidle" });
      const o = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      if (o) { failures++; console.log(`[OVERFLOW] ${vp.w} ${route}`); }
    }
    const okErr = errs.length === 0 && perrs.length === 0 && bad.length === 0;
    if (!okErr) failures++;
    console.log(`[ERRORS ${vp.w} ${okErr ? "PASS" : "FAIL"}] console=${errs.length} page=${perrs.length} assets>=400=${bad.length} ${JSON.stringify([...errs, ...perrs, ...bad])}`);
    await ctx.close();
  }
  console.log(`\nTotal failures: ${failures}`);
  if (failures) process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  web.close(); api.kill("SIGTERM");
}
