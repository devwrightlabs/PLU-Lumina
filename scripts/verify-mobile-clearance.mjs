import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");
const ROOT = "/workspace/plu-lumina-sprint";
const DIST = path.join(ROOT, "artifacts/lumina/dist/public");
const SHOTS = process.env.SHOTS || path.join(ROOT, "qa-screenshots");
fs.mkdirSync(SHOTS, { recursive: true });
const API_PORT = 4791, WEB_PORT = 4792;
const MIME = { ".html": "text/html; charset=utf-8", ".js": "application/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".jpg": "image/jpeg", ".txt": "text/plain" };
const api = spawn("pnpm", ["--filter", "@workspace/api-server", "exec", "tsx", "--tsconfig", "tsconfig.json", "src/index.ts"], { cwd: ROOT, env: { ...process.env, NODE_ENV: "test", PORT: String(API_PORT), LUMINA_JWT_SECRET: "local-verify-jwt-secret-32-chars-min" }, stdio: "ignore" });
async function waitApi() { for (let i = 0; i < 60; i++) { try { if ((await fetch(`http://127.0.0.1:${API_PORT}/healthz`)).ok) return; } catch {} await new Promise((r) => setTimeout(r, 250)); } throw new Error("api not up"); }
const web = http.createServer((req, res) => {
  const url = new URL(req.url || "/", "http://x");
  if (url.pathname.startsWith("/api/")) { const p = http.request({ hostname: "127.0.0.1", port: API_PORT, path: url.pathname + url.search, method: req.method, headers: req.headers }, (pr) => { res.writeHead(pr.statusCode || 502, pr.headers); pr.pipe(res); }); req.pipe(p); return; }
  let f = path.join(DIST, url.pathname === "/" ? "index.html" : url.pathname);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(DIST, "index.html");
  res.writeHead(200, { "Content-Type": MIME[path.extname(f)] || "application/octet-stream" });
  fs.createReadStream(f).pipe(res);
});
function chrome() { for (const c of ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"]) if (fs.existsSync(c)) return c; const d = path.join(process.env.HOME || "/root", ".cache/ms-playwright"); if (fs.existsSync(d)) for (const x of fs.readdirSync(d).sort().reverse()) for (const s of ["chrome-linux/chrome", "chrome-linux64/chrome"]) { const b = path.join(d, x, s); if (fs.existsSync(b)) return b; } }

const ROUTES = ["/", "/shield", "/support", "/pro", "/watchtower", "/portfolio", "/history", "/studio"];
let failures = 0, browser;
const rows = [];
try {
  await waitApi();
  await new Promise((r) => web.listen(WEB_PORT, "127.0.0.1", r));
  browser = await chromium.launch({ executablePath: chrome(), headless: true, args: ["--no-sandbox"] });
  for (const vp of [{ w: 375, h: 812 }, { w: 390, h: 844 }, { w: 430, h: 932 }]) {
    const ctx = await browser.newContext({ viewport: { width: vp.w, height: vp.h } });
    const page = await ctx.newPage();
    const errs = [], perrs = [], bad = [];
    page.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
    page.on("pageerror", (e) => perrs.push(String(e)));
    page.on("response", (r) => { if (r.status() >= 400) bad.push(r.status() + " " + r.url()); });
    const measure = async (label) => {
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await page.waitForTimeout(350);
      const m = await page.evaluate(() => {
        const nav = document.querySelector('nav[aria-label="Phone navigation"]').getBoundingClientRect();
        const fixedBars = [...document.querySelectorAll("body *")].filter((el) => { const cs = getComputedStyle(el); return cs.position === "fixed" && el.getBoundingClientRect().height > 0 && el.getBoundingClientRect().top > window.innerHeight / 2 && !el.closest('nav[aria-label="Phone navigation"]') && el.getAttribute("aria-label") !== "Phone navigation"; }).map((el) => ({ top: el.getBoundingClientRect().top, label: (el.textContent || "").trim().slice(0, 30) }));
        const obstructionTop = Math.min(nav.top, ...fixedBars.map((b) => b.top));
        const footer = document.querySelector("footer");
        const footerEls = [...footer.querySelectorAll("p, a")].map((el) => ({ label: el.textContent.trim().slice(0, 40), bottom: el.getBoundingClientRect().bottom }));
        const main = document.querySelector("main");
        const content = [...main.querySelectorAll("button, a, input, textarea, p, li, h1, h2")].filter((el) => el.getBoundingClientRect().height > 0).map((el) => ({ label: (el.textContent || el.placeholder || el.tagName).trim().slice(0, 40), bottom: el.getBoundingClientRect().bottom }));
        const lowestContent = content.sort((a, b) => b.bottom - a.bottom)[0];
        return { navTop: nav.top, fixedBars, obstructionTop, footerEls, lowestContent, sw: document.documentElement.scrollWidth, iw: window.innerWidth, footerPad: getComputedStyle(footer).paddingBottom };
      });
      const footerMin = Math.min(...m.footerEls.map((f) => m.obstructionTop - f.bottom));
      const contentClear = m.lowestContent ? m.obstructionTop - m.lowestContent.bottom : null;
      const ok = footerMin >= 16 && m.sw <= m.iw;
      if (!ok) failures++;
      rows.push({ vp: vp.w + "x" + vp.h, label, ok, obstructionTop: m.obstructionTop, navTop: m.navTop, fixedBars: m.fixedBars, footerMin, contentClear, lowestContent: m.lowestContent, sw: m.sw, iw: m.iw, footerPad: m.footerPad, footerEls: m.footerEls });
    };
    for (const route of ROUTES) {
      await page.goto(`http://127.0.0.1:${WEB_PORT}${route}`, { waitUntil: "networkidle" });
      await measure(route + " (initial)");
      if (route === "/shield") {
        if (vp.w === 390 && process.env.SHOT_PREFIX) await page.screenshot({ path: path.join(SHOTS, process.env.SHOT_PREFIX + "shield-initial-bottom-390.png") });
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.locator("textarea").first().fill("minepi-claim.xyz");
        await page.getByRole("button", { name: /Check with Lumina Shield/i }).click();
        await page.waitForTimeout(900);
        const highs = await page.evaluate(() => [...document.querySelectorAll("main *")].filter((e) => e.children.length === 0 && /^high:/.test(e.textContent.trim())).length);
        await measure("/shield (after minepi-claim.xyz scan, high=" + highs + ")");
        if (vp.w === 390 && process.env.SHOT_PREFIX) await page.screenshot({ path: path.join(SHOTS, "shield-bottom-clearance-390.png") });
      }
    }
    const okErr = errs.length === 0 && perrs.length === 0 && bad.length === 0;
    if (!okErr) failures++;
    rows.push({ vp: vp.w, errors: { console: errs.length, page: perrs.length, bad: bad.length, detail: [...errs, ...perrs, ...bad] }, ok: okErr });
    await ctx.close();
  }
  for (const r of rows) {
    if (r.errors) { console.log(`[ERRORS ${r.vp} ${r.ok ? "PASS" : "FAIL"}] ${JSON.stringify(r.errors)}`); continue; }
    console.log(`[${r.ok ? "PASS" : "FAIL"}] ${r.vp} ${r.label} obstructionTop=${r.obstructionTop.toFixed(1)} navTop=${r.navTop.toFixed(1)} fixedBars=${JSON.stringify(r.fixedBars)} footerMinClearance=${r.footerMin.toFixed(1)}px lowestContent="${r.lowestContent?.label}" contentClearance=${r.contentClear?.toFixed(1)}px footerPad=${r.footerPad} sw/iw=${r.sw}/${r.iw}`);
    if (process.env.VERBOSE) console.log("    footer:", JSON.stringify(r.footerEls.map((f) => f.label + "@" + f.bottom.toFixed(1))));
  }
  console.log("Total failures:", failures);
  if (failures) process.exitCode = 1;
} finally { if (browser) await browser.close(); web.close(); api.kill("SIGTERM"); }
