import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");

const ROOT = "/workspace/plu-lumina-sprint";
const DIST_PUBLIC = path.join(ROOT, "artifacts/lumina/dist/public");
const SCREENSHOT_DIR = path.join(ROOT, "qa-screenshots");
fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

const API_PORT = 4391;
const WEB_PORT = 4392;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
};

function findChromium() {
  const candidates = [
    process.env.CHROME_PATH,
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  const cacheDir = path.join(process.env.HOME || "/root", ".cache/ms-playwright");
  if (fs.existsSync(cacheDir)) {
    for (const d of fs.readdirSync(cacheDir).sort().reverse()) {
      const bin = path.join(cacheDir, d, "chrome-linux/chrome");
      if (fs.existsSync(bin)) return bin;
      const bin64 = path.join(cacheDir, d, "chrome-linux64/chrome");
      if (fs.existsSync(bin64)) return bin64;
    }
  }
  return undefined;
}

const apiProc = spawn("pnpm", ["--filter", "@workspace/api-server", "exec", "tsx", "--tsconfig", "tsconfig.json", "src/index.ts"], {
  cwd: ROOT,
  env: {
    ...process.env,
    NODE_ENV: "test",
    PORT: String(API_PORT),
    LUMINA_JWT_SECRET: "local-verify-jwt-secret-32-chars-min",
  },
  stdio: ["ignore", "pipe", "pipe"],
});

async function waitForApi() {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${API_PORT}/healthz`);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("API server did not start in time");
}

const webServer = http.createServer((req, res) => {
  const url = new URL(req.url || "/", `http://127.0.0.1:${WEB_PORT}`);
  if (url.pathname.startsWith("/api/")) {
    const proxyReq = http.request(
      {
        hostname: "127.0.0.1",
        port: API_PORT,
        path: url.pathname + url.search,
        method: req.method,
        headers: req.headers,
      },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
        proxyRes.pipe(res);
      },
    );
    proxyReq.on("error", () => {
      res.writeHead(502);
      res.end("Bad Gateway");
    });
    req.pipe(proxyReq);
    return;
  }

  let filePath = path.join(DIST_PUBLIC, url.pathname === "/" ? "index.html" : url.pathname);
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(DIST_PUBLIC, "index.html");
  }
  const ext = path.extname(filePath);
  res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
  fs.createReadStream(filePath).pipe(res);
});

const VIEWPORTS = [
  { name: "375", width: 375, height: 812 },
  { name: "390", width: 390, height: 844 },
  { name: "430", width: 430, height: 932 },
];

const ROUTES = ["/", "/support", "/pro", "/shield", "/studio", "/terms", "/privacy", "/refund"];

let browser;
try {
  await waitForApi();
  await new Promise((resolve) => webServer.listen(WEB_PORT, "127.0.0.1", resolve));

  // Seed one public item on the Support Hub so the board renders a real item + upvote button
  await fetch(`http://127.0.0.1:${API_PORT}/api/support/items`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      kind: "feature",
      title: "Batch Shield scanner for Pi domain lists",
      body: "Paste multiple Pi ecosystem links at once and get a single risk summary.",
    }),
  });

  const executablePath = findChromium();
  browser = await chromium.launch({ executablePath, headless: true, args: ["--no-sandbox"] });

  const results = [];
  let totalFailures = 0;

  for (const vp of VIEWPORTS) {
    const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
    // Intercept external pi-sdk.js and Google fonts gracefully only if offline; otherwise let them load
    const page = await context.newPage();

    for (const route of ROUTES) {
      const consoleErrors = [];
      const pageErrors = [];
      const failedAssets = [];

      const onConsole = (msg) => {
        if (msg.type() === "error") consoleErrors.push(msg.text());
      };
      const onPageErr = (err) => pageErrors.push(String(err));
      const onRes = (res) => {
        if (res.status() >= 400) failedAssets.push(`${res.status()} ${res.url()}`);
      };

      page.on("console", onConsole);
      page.on("pageerror", onPageErr);
      page.on("response", onRes);

      await page.goto(`http://127.0.0.1:${WEB_PORT}${route}`, { waitUntil: "networkidle", timeout: 20000 });
      await page.waitForTimeout(250);

      const metrics = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        overflow: document.documentElement.scrollWidth > window.innerWidth,
        h1: document.querySelector("h1")?.textContent?.trim() || "",
      }));

      page.off("console", onConsole);
      page.off("pageerror", onPageErr);
      page.off("response", onRes);

      const ok =
        consoleErrors.length === 0 &&
        pageErrors.length === 0 &&
        failedAssets.length === 0 &&
        !metrics.overflow;
      if (!ok) totalFailures++;

      results.push({
        viewport: `${vp.width}x${vp.height}`,
        route,
        ok,
        overflow: metrics.overflow,
        scrollWidth: metrics.scrollWidth,
        innerWidth: metrics.innerWidth,
        consoleErrors,
        pageErrors,
        failedAssets,
      });

      const slug = route === "/" ? "home" : route.slice(1);
      if (route === "/" || route === "/support" || (vp.name === "375" && (route === "/pro" || route === "/shield"))) {
        await page.screenshot({
          path: path.join(SCREENSHOT_DIR, `${slug}-${vp.name}.png`),
          fullPage: true,
        });
      }
    }
    await context.close();
  }

  for (const r of results) {
    const status = r.ok ? "PASS" : "FAIL";
    console.log(
      `[${status}] ${r.viewport} ${r.route.padEnd(10)} scrollWidth=${r.scrollWidth}/${r.innerWidth} consoleErr=${r.consoleErrors.length} pageErr=${r.pageErrors.length} failedAssets=${r.failedAssets.length}`,
    );
    if (!r.ok) {
      console.log("  Details:", JSON.stringify({ consoleErrors: r.consoleErrors, pageErrors: r.pageErrors, failedAssets: r.failedAssets }));
    }
  }

  console.log(`\nTotal checks: ${results.length}, Failures: ${totalFailures}`);
  if (totalFailures > 0) process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  webServer.close();
  apiProc.kill("SIGTERM");
}
