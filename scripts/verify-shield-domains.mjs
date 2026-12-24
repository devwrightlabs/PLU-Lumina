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
const API_PORT = 4591, WEB_PORT = 4592;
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
let failures = 0, browser;
try {
  await waitApi();
  await new Promise((r) => web.listen(WEB_PORT, "127.0.0.1", r));
  browser = await chromium.launch({ executablePath: chrome(), headless: true, args: ["--no-sandbox"] });
  for (const vp of [{ w: 375, h: 812 }, { w: 390, h: 844 }]) {
    const ctx = await browser.newContext({ viewport: { width: vp.w, height: vp.h } });
    const page = await ctx.newPage();
    const errs = [], perrs = [], bad = [];
    page.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
    page.on("pageerror", (e) => perrs.push(String(e)));
    page.on("response", (r) => { if (r.status() >= 400) bad.push(r.status() + " " + r.url()); });
    const check = async (value) => {
      await page.goto(`http://127.0.0.1:${WEB_PORT}/shield`, { waitUntil: "networkidle" });
      await page.locator("textarea").first().fill(value);
      await page.getByRole("button", { name: /Check with Lumina Shield/i }).click();
      await page.waitForTimeout(800);
      return page.evaluate(() => ({ text: document.body.innerText, placeholder: document.querySelector("textarea")?.placeholder || "", overflow: document.documentElement.scrollWidth > window.innerWidth, sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
    };
    const d = await check("minepi-claim.xyz");
    const okD = /high:/.test(d.text) && /phishing/i.test(d.text) && !d.text.includes("Unrecognized") && !d.overflow;
    if (!okD) failures++;
    console.log(`[SHIELD ${vp.w}x${vp.h} minepi-claim.xyz ${okD ? "PASS" : "FAIL"}] ` + JSON.stringify(d.text.split("\n").filter((l) => /^(high|medium|low):/.test(l))) + ` placeholder="${d.placeholder}" overflow=${d.sw}/${d.iw}`);
    if (vp.w === 390) await page.screenshot({ path: path.join(SHOTS, "shield-bare-domain-390.png"), fullPage: true });
    const e = await check("example.com");
    const okE = e.text.includes("No common scam patterns found") && !e.text.includes("Unrecognized");
    if (!okE) failures++;
    console.log(`[SHIELD ${vp.w}x${vp.h} example.com ${okE ? "PASS" : "FAIL"}]`);
    const b2 = await check("pi-airdrop-bonus.com/claim");
    const okB = /high:/.test(b2.text) && !b2.text.includes("Unrecognized");
    if (!okB) failures++;
    console.log(`[SHIELD ${vp.w}x${vp.h} pi-airdrop-bonus.com/claim ${okB ? "PASS" : "FAIL"}]`);
    const n = await check("not-a-real-address-qa");
    const okN = n.text.includes("Unrecognized address or URL format") && n.text.includes("domain (e.g. example.com)") && !n.text.includes("No common scam patterns found");
    if (!okN) failures++;
    console.log(`[SHIELD ${vp.w}x${vp.h} not-a-real-address-qa ${okN ? "PASS" : "FAIL"}] shown="${(n.text.match(/Unrecognized[^\n]*/) || [""])[0]}"`);
    const okErr = errs.length === 0 && perrs.length === 0 && bad.length === 0;
    if (!okErr) failures++;
    console.log(`[ERRORS ${vp.w} ${okErr ? "PASS" : "FAIL"}] console=${errs.length} page=${perrs.length} assets>=400=${bad.length}`);
    await ctx.close();
  }
  console.log(`Total failures: ${failures}`);
  if (failures) process.exitCode = 1;
} finally { if (browser) await browser.close(); web.close(); api.kill("SIGTERM"); }
