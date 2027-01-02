// Verify that the footer is fully visible and tappable above the fixed phone navigation.
// Run after building the app:
//   PORT=4173 BASE_PATH=/ NODE_ENV=production pnpm --filter @workspace/lumina run build
//   node artifacts/lumina/test/footer-clearance-browser.mjs
// Optional: LUMINA_BASE_URL to test an already running server, PLAYWRIGHT_MODULE to point at playwright.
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
const ROUTES = ["/", "/terms", "/privacy", "/refund", "/shield", "/pro"];
const VIEWPORTS = [[375, 812], [390, 844]];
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
        return Response.json({ error: "API unavailable in local footer clearance test" }, { status: 503 });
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

let browser;
let server;
let passed = 0;
let failed = 0;
try {
  const chromium = await loadChromium();
  server = process.env.LUMINA_BASE_URL ? null : await startServer();
  const base = (process.env.LUMINA_BASE_URL || "http://127.0.0.1:" + server.address().port).replace(/\/$/, "");
  const executablePath = process.env.CHROME_PATH ||
    [chromium.executablePath(), "/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) => p && existsSync(p));
  browser = await chromium.launch({ executablePath });

  for (const [width, height] of VIEWPORTS) {
    const context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true });
    try {
      for (const route of ROUTES) {
        const page = await context.newPage();
        const label = route + " " + width + "x" + height;
        try {
          const errors = [];
          page.on("pageerror", (error) => errors.push(error.message));
          await page.goto(base + route, { waitUntil: "load" });
          await page.locator("footer.lumina-footer a").last().waitFor({ state: "visible" });
          const result = await page.evaluate(async () => {
            await document.fonts.ready;
            const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
            for (let i = 0; i < 3; i++) {
              window.scrollTo({ top: document.documentElement.scrollHeight, left: 0, behavior: "instant" });
              await frame();
            }
            const nav = document.querySelector('nav[aria-label="Phone navigation"]');
            const footer = document.querySelector("footer.lumina-footer");
            if (!nav || !footer) throw new Error("Phone navigation or footer not found");
            const links = [...footer.querySelectorAll("a[href]")];
            if (!links.length) throw new Error("Footer has no links");
            const navRect = nav.getBoundingClientRect();
            const last = links[links.length - 1];
            const lastRect = last.getBoundingClientRect();
            const hit = document.elementFromPoint(
              lastRect.left + lastRect.width / 2,
              lastRect.top + lastRect.height / 2,
            );
            return {
              atBottom: Math.ceil(window.scrollY + window.innerHeight) >= document.documentElement.scrollHeight - 1,
              navTop: navRect.top,
              navHeight: navRect.height,
              navBackground: getComputedStyle(nav).backgroundColor,
              layoutPadding: parseFloat(getComputedStyle(nav.parentElement).paddingBottom),
              lastHit: Boolean(hit && (hit === last || last.contains(hit))),
              hitDescription: hit ? hit.tagName.toLowerCase() + " " + (hit.textContent || "").trim().slice(0, 60) : "nothing",
              links: links.map((link) => {
                const r = link.getBoundingClientRect();
                const target = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
                return {
                  text: link.textContent.trim(),
                  top: r.top,
                  bottom: r.bottom,
                  left: r.left,
                  right: r.right,
                  hit: Boolean(target && (target === link || link.contains(target))),
                };
              }),
              overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth,
            };
          });
          assert.equal(result.atBottom, true, "page did not reach the bottom");
          assert.ok(result.navHeight > 0, "phone navigation is not visible");
          assert.equal(result.lastHit, true, "last footer link is covered by: " + result.hitDescription);
          for (const link of result.links) {
            assert.ok(link.top >= 0 && link.bottom <= result.navTop,
              'footer link "' + link.text + '" (' + link.top + "–" + link.bottom + ") must sit above nav top " + result.navTop);
            assert.ok(link.left >= 0 && link.right <= width, 'footer link "' + link.text + '" is outside the viewport');
            assert.equal(link.hit, true, 'footer link "' + link.text + '" is not tappable at its center');
          }
          assert.ok(Math.abs(result.layoutPadding - result.navHeight) < 0.5,
            "shared layout padding " + result.layoutPadding + "px differs from measured nav height " + result.navHeight + "px");
          assert.equal(result.overflow, 0, "horizontal overflow");
          assert.deepEqual(errors, [], "page errors");

          if (["/terms", "/privacy", "/refund"].includes(route)) {
            const legal = await page.evaluate(() => {
              const links = [...document.querySelectorAll("main article .legal-inline-link")];
              return links.map((link, index) => {
                link.scrollIntoView({ block: "center", behavior: "instant" });
                const r = link.getBoundingClientRect();
                const x = r.left + r.width / 2;
                const y = r.top + r.height / 2;
                const points = [[x, y], [x, r.top + 2], [x, r.bottom - 2], [r.left + 2, y], [r.right - 2, y]];
                const overlaps = links.flatMap((other, otherIndex) => {
                  if (otherIndex <= index) return [];
                  const o = other.getBoundingClientRect();
                  const w = Math.min(r.right, o.right) - Math.max(r.left, o.left);
                  const h = Math.min(r.bottom, o.bottom) - Math.max(r.top, o.top);
                  return w > 0.5 && h > 0.5 ? [other.textContent] : [];
                });
                return {
                  text: link.textContent,
                  display: getComputedStyle(link).display,
                  width: r.width,
                  height: r.height,
                  overlaps,
                  hits: points.map(([px, py]) => {
                    const target = document.elementFromPoint(px, py);
                    return Boolean(target && (target === link || link.contains(target)));
                  }),
                };
              });
            });
            assert.ok(legal.length > 0, "legal inline links not found");
            for (const link of legal) {
              assert.equal(link.display, "inline", link.text + " must flow as inline text");
              assert.ok(link.width >= 44 && link.height >= 44, link.text + " tap target is smaller than 44x44");
              assert.deepEqual(link.overlaps, [], link.text + " overlaps another legal link's tap target");
              assert.ok(link.hits.every(Boolean), link.text + " tap target is intercepted by another element");
            }
          }
          passed++;
          console.log("PASS " + label + " (nav " + result.navHeight + "px, gap " +
            (result.navTop - result.links[result.links.length - 1].bottom).toFixed(1) + "px)");
        } catch (error) {
          failed++;
          console.error("FAIL " + label + ": " + (error instanceof Error ? error.message : String(error)));
        } finally {
          await page.close();
        }
      }
    } finally {
      await context.close();
    }
  }
} finally {
  if (browser) await browser.close();
  if (server) await new Promise((resolve) => server.close(resolve));
}
console.log(JSON.stringify({ passed, failed }));
process.exitCode = failed ? 1 : 0;
