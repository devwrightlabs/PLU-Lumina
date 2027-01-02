import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import worker, { isFileAsset } from "../public/_worker.js";

const CSP_ANCESTORS = "frame-ancestors 'self' https://*.pinet.com https://*.minepi.com https://*.piappengine.com https://*.staging.piappengine.com";

function assetsEnv(extra = {}) {
  const files = {
    "/index.html": { body: "<!doctype html><title>PLU-Lumina</title>", type: "text/html; charset=utf-8" },
    "/assets/app.js": { body: "console.log(1)", type: "application/javascript" },
    "/favicon.ico": { body: "ico", type: "application/octet-stream" },
    "/og-image.png": { body: "png", type: "image/png" },
    "/sitemap.xml": { body: '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://plu-lumina-app.pages.dev/</loc></url></urlset>', type: "application/octet-stream" },
    "/manifest.json": { body: '{"name":"PLU-Lumina","short_name":"PLU-Lumina","start_url":"/","display":"standalone"}', type: "application/octet-stream" },
    "/icon-192.png": { body: "png192", type: "application/octet-stream" },
    "/icon-512.png": { body: "png512", type: "application/octet-stream" },
    "/robots.txt": { body: "User-agent: *\nAllow: /\nSitemap: https://plu-lumina-app.pages.dev/sitemap.xml\n", type: "application/octet-stream" },
  };
  return {
    ASSETS: {
      async fetch(request) {
        const url = new URL(request.url);
        const file = files[url.pathname];
        if (!file) return new Response("missing", { status: 404, headers: { "X-Frame-Options": "DENY" } });
        return new Response(file.body, { status: 200, headers: { "Content-Type": file.type, "X-Frame-Options": "DENY" } });
      },
    },
    ...extra,
  };
}

test("POST /api/intel/shield is forwarded through UPSTREAM with method, body, and query", async () => {
  let seen;
  const env = assetsEnv({
    UPSTREAM: {
      async fetch(request) {
        seen = {
          method: request.method,
          url: request.url,
          body: await request.text(),
          auth: request.headers.get("authorization"),
        };
        return new Response(JSON.stringify({ findings: [] }), { status: 200, headers: { "content-type": "application/json" } });
      },
    },
  });
  const res = await worker.fetch(new Request("https://plu-lumina-app.pages.dev/api/intel/shield?src=qa", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer test" },
    body: JSON.stringify({ text: "example.com" }),
  }), env);
  assert.equal(res.status, 200);
  assert.equal(seen.method, "POST");
  assert.equal(new URL(seen.url).pathname, "/api/intel/shield");
  assert.equal(new URL(seen.url).search, "?src=qa");
  assert.equal(seen.body, JSON.stringify({ text: "example.com" }));
  assert.equal(seen.auth, "Bearer test");
  assert.match(res.headers.get("content-type"), /application\/json/);
});

test("GET /api/billing/plans uses UPSTREAM and returns JSON", async () => {
  const env = assetsEnv({
    UPSTREAM: {
      async fetch(request) {
        assert.equal(request.method, "GET");
        assert.equal(new URL(request.url).pathname, "/api/billing/plans");
        return new Response(JSON.stringify({ plans: [{ id: "free" }] }), { status: 200, headers: { "content-type": "application/json" } });
      },
    },
  });
  const res = await worker.fetch(new Request("https://plu-lumina-app.pages.dev/api/billing/plans"), env);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.plans[0].id, "free");
});

test("falls back to workers.dev when UPSTREAM is not bound", async () => {
  const original = globalThis.fetch;
  let target;
  let method;
  globalThis.fetch = async (input, init) => {
    target = String(input);
    method = init?.method;
    return new Response(JSON.stringify({ plans: [] }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const res = await worker.fetch(new Request("https://plu-lumina-app.pages.dev/api/billing/plans?x=1"), assetsEnv());
    assert.equal(res.status, 200);
    assert.equal(target, "https://plu-lumina.devwrightlabs.workers.dev/api/billing/plans?x=1");
    assert.equal(method, "GET");
  } finally {
    globalThis.fetch = original;
  }
});

test("SPA route /pro falls back to index.html with Pi App Studio CSP and no X-Frame-Options", async () => {
  const res = await worker.fetch(new Request("https://plu-lumina-app.pages.dev/pro"), assetsEnv());
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /text\/html/);
  assert.match(await res.text(), /PLU-Lumina/);
  const csp = res.headers.get("content-security-policy") || "";
  assert.ok(csp.includes(CSP_ANCESTORS), csp);
  assert.equal(res.headers.get("x-frame-options"), null);
});

test("static asset keeps its type and drops X-Frame-Options", async () => {
  const res = await worker.fetch(new Request("https://plu-lumina-app.pages.dev/assets/app.js"), assetsEnv());
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /javascript/);
  assert.equal(res.headers.get("x-frame-options"), null);
  assert.ok((res.headers.get("content-security-policy") || "").includes("frame-ancestors"));
});

test("missing asset with an extension stays 404", async () => {
  const res = await worker.fetch(new Request("https://plu-lumina-app.pages.dev/missing.js"), assetsEnv());
  assert.equal(res.status, 404);
});

test("validation-key.txt returns configured env value as text/plain", async () => {
  const res = await worker.fetch(new Request("https://plu-lumina-app.pages.dev/validation-key.txt"), assetsEnv({ PI_VALIDATION_KEY: "  test-validation-value  " }));
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") || "", /text\/plain/);
  assert.equal(await res.text(), "test-validation-value");
});

test("validation-key.txt accepts VALADATIONKEYTXT when PI_VALIDATION_KEY is unset", async () => {
  const res = await worker.fetch(new Request("https://plu-lumina-app.pages.dev/validation-key.txt"), assetsEnv({ VALADATIONKEYTXT: "alt-validation-value" }));
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") || "", /text\/plain/);
  assert.equal(await res.text(), "alt-validation-value");
});

test("validation-key.txt is 404 text/plain when unset and upstream is the SPA shell", async () => {
  const env = assetsEnv({
    UPSTREAM: {
      async fetch() {
        return new Response("<!DOCTYPE html><html><body>spa</body></html>", { status: 200, headers: { "content-type": "text/plain; charset=utf-8" } });
      },
    },
  });
  const res = await worker.fetch(new Request("https://plu-lumina-app.pages.dev/validation-key.txt"), env);
  assert.equal(res.status, 404);
  assert.match(res.headers.get("content-type") || "", /text\/plain/);
  assert.equal((res.headers.get("content-type") || "").includes("text/html"), false);
  assert.equal(await res.text(), "validation-key.txt not configured");
});

test("validation-key.txt returns a real static text asset when env is unset", async () => {
  const env = {
    ASSETS: {
      async fetch(request) {
        const url = new URL(request.url);
        if (url.pathname === "/validation-key.txt") {
          return new Response("static-validation-value\n", { status: 200, headers: { "content-type": "text/plain; charset=utf-8" } });
        }
        return new Response("<!doctype html>", { status: 404, headers: { "content-type": "text/html" } });
      },
    },
  };
  const res = await worker.fetch(new Request("https://plu-lumina-app.pages.dev/validation-key.txt"), env);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") || "", /text\/plain/);
  assert.equal((await res.text()).trim(), "static-validation-value");
});

test("workers.dev fallback strips incoming Host header", async () => {
  const original = globalThis.fetch;
  let seenHeaders;
  globalThis.fetch = async (_input, init) => {
    seenHeaders = new Headers(init?.headers);
    return new Response(JSON.stringify({ flags: {} }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const req = new Request("https://plu-lumina-app.pages.dev/api/features", {
      headers: { host: "plu-lumina-app.pages.dev", "x-admin-token": "sample" },
    });
    const res = await worker.fetch(req, assetsEnv());
    assert.equal(res.status, 200);
    assert.equal(seenHeaders.get("host"), null);
    assert.equal(seenHeaders.get("x-admin-token"), "sample");
  } finally {
    globalThis.fetch = original;
  }
});

test("validation-key.txt always sets X-Content-Type-Options: nosniff", async () => {
  const resSet = await worker.fetch(
    new Request("https://plu-lumina-app.pages.dev/validation-key.txt"),
    assetsEnv({ PI_VALIDATION_KEY: "test-key" }),
  );
  assert.equal(resSet.status, 200);
  assert.equal(resSet.headers.get("x-content-type-options"), "nosniff");

  const resUnset = await worker.fetch(
    new Request("https://plu-lumina-app.pages.dev/validation-key.txt"),
    assetsEnv({
      UPSTREAM: {
        async fetch() {
          return new Response("<!doctype html><html></html>", { status: 200, headers: { "content-type": "text/html" } });
        },
      },
    }),
  );
  assert.equal(resUnset.status, 404);
  assert.equal(resUnset.headers.get("x-content-type-options"), "nosniff");
});

test("known SPA route /shield returns 200 HTML with Permissions-Policy", async () => {
  const res = await worker.fetch(new Request("https://plu-lumina-app.pages.dev/shield"), assetsEnv());
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") || "", /text\/html/);
  assert.equal(res.headers.get("permissions-policy"), "camera=(), microphone=(), geolocation=()");
  assert.ok((res.headers.get("content-security-policy") || "").includes(CSP_ANCESTORS));
});

test("/favicon.ico is served from ASSETS as 200 image/x-icon", async () => {
  const res = await worker.fetch(new Request("https://plu-lumina-app.pages.dev/favicon.ico"), assetsEnv());
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/x-icon");
  assert.equal(await res.text(), "ico");
});

test("unknown route returns real HTTP 404 with branded SPA HTML", async () => {
  const res = await worker.fetch(new Request("https://plu-lumina-app.pages.dev/does-not-exist-404"), assetsEnv());
  assert.equal(res.status, 404);
  assert.match(res.headers.get("content-type") || "", /text\/html/);
  assert.match(await res.text(), /PLU-Lumina/);
  assert.equal(res.headers.get("x-frame-options"), null);
});

test("/og-image.png is served from ASSETS as 200 image/png", async () => {
  const res = await worker.fetch(new Request("https://plu-lumina-app.pages.dev/og-image.png"), assetsEnv());
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") || "", /image\/png/);
});

test("every static App.tsx route is whitelisted by Pages _worker.js and legacy-worker.js", async () => {
  const { readFile } = await import("node:fs/promises");
  const app = await readFile(new URL("../src/App.tsx", import.meta.url), "utf8");
  const pages = await readFile(new URL("../public/_worker.js", import.meta.url), "utf8");
  const legacy = await readFile(new URL("../../../cloudflare/worker/src/legacy-worker.js", import.meta.url), "utf8");
  const routes = [...app.matchAll(/<Route\s+path="([^"]+)"/g)].map((m) => m[1]).filter((path) => !path.includes(":") && !path.includes("*"));
  assert.ok(routes.length >= 12, "expected static routes in App.tsx");
  const pagesBlock = pages.slice(pages.indexOf("SPA_ROUTES"), pages.indexOf("function isApiPath"));
  const legacyLine = legacy.split(/\r?\n/).find((line) => line.includes("spaRoutes")) || "";
  for (const route of routes) {
    assert.ok(pagesBlock.includes(`"${route}"`), `Pages _worker.js missing ${route}`);
    assert.ok(legacyLine.includes(`"${route}"`), `legacy-worker.js missing ${route}`);
  }
});

test("/sitemap.xml is served as 200 application/xml with the public urlset", async () => {
  const res = await worker.fetch(new Request("https://plu-lumina-app.pages.dev/sitemap.xml"), assetsEnv());
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") || "", /application\/xml/);
  const body = await res.text();
  assert.match(body, /<urlset\b/);
  assert.match(body, /https:\/\/plu-lumina-app\.pages\.dev/);
  assert.doesNotMatch(body, /<!DOCTYPE html>/i);
});

test("/manifest.json is served as 200 JSON for PLU-Lumina", async () => {
  const res = await worker.fetch(new Request("https://plu-lumina-app.pages.dev/manifest.json"), assetsEnv());
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") || "", /application\/(manifest\+json|json)/);
  const data = await res.json();
  assert.equal(data.name, "PLU-Lumina");
  assert.equal(data.short_name, "PLU-Lumina");
});

test("/icon-192.png and /icon-512.png are served as 200 image/png", async () => {
  for (const path of ["/icon-192.png", "/icon-512.png"]) {
    const res = await worker.fetch(new Request("https://plu-lumina-app.pages.dev" + path), assetsEnv());
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") || "", /image\/png/);
  }
});

test("/robots.txt is served as 200 text/plain with the sitemap directive", async () => {
  const res = await worker.fetch(new Request("https://plu-lumina-app.pages.dev/robots.txt"), assetsEnv());
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") || "", /text\/plain/);
  const body = await res.text();
  assert.match(body, /Sitemap: https:\/\/plu-lumina-app\.pages\.dev\/sitemap\.xml/);
  assert.doesNotMatch(body, /<!DOCTYPE html>/i);
});

test("unknown route 404 sets X-Robots-Tag noindex, nofollow", async () => {
  const res = await worker.fetch(new Request("https://plu-lumina-app.pages.dev/nonexistent-xyz"), assetsEnv());
  assert.equal(res.status, 404);
  assert.equal(res.headers.get("x-robots-tag"), "noindex, nofollow");
});

test("valid route / does not set X-Robots-Tag noindex, nofollow", async () => {
  const res = await worker.fetch(new Request("https://plu-lumina-app.pages.dev/"), assetsEnv());
  assert.equal(res.status, 200);
  assert.notEqual(res.headers.get("x-robots-tag"), "noindex, nofollow");
});

test("GET /shield with conditional headers returns full HTML, never an empty 304 rewritten to 200", async () => {
  const env = {
    ASSETS: {
      async fetch(request) {
        const url = new URL(request.url);
        if (url.pathname !== "/index.html") return new Response("missing", { status: 404 });
        if (request.headers.get("if-none-match") || request.headers.get("if-modified-since")) {
          return new Response(null, { status: 304, headers: { etag: '"abc"' } });
        }
        return new Response("<!doctype html><title>PLU-Lumina</title><body>shield shell</body>", {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8", ETag: '"abc"', "Cache-Control": "public, max-age=0" },
        });
      },
    },
  };
  const res = await worker.fetch(new Request("https://plu-lumina-app.pages.dev/shield", {
    headers: {
      "If-None-Match": '"abc"',
      "If-Modified-Since": "Fri, 25 Dec 2026 00:00:00 GMT",
    },
  }), env);
  const body = await res.text();
  assert.equal(res.status, 200);
  assert.ok(body.length > 0);
  assert.match(body, /<!doctype html>/i);
  assert.equal(res.headers.get("etag"), '"abc"');
  assert.match(res.headers.get("content-security-policy") || "", /frame-ancestors/);
});

test("GET /nonexistent-404 with If-None-Match returns 404 HTML and noindex", async () => {
  const env = {
    ASSETS: {
      async fetch(request) {
        const url = new URL(request.url);
        if (url.pathname !== "/index.html") return new Response("missing", { status: 404 });
        if (request.headers.get("if-none-match") || request.headers.get("if-modified-since")) {
          return new Response(null, { status: 304, headers: { etag: '"abc"' } });
        }
        return new Response("<!doctype html><title>PLU-Lumina</title><body>not found shell</body>", {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8", ETag: '"abc"' },
        });
      },
    },
  };
  const res = await worker.fetch(new Request("https://plu-lumina-app.pages.dev/nonexistent-404", {
    headers: { "If-None-Match": '"abc"' },
  }), env);
  const body = await res.text();
  assert.equal(res.status, 404);
  assert.ok(body.length > 0);
  assert.match(body, /<!doctype html>/i);
  assert.equal(res.headers.get("x-robots-tag"), "noindex, nofollow");
});

test("missing file assets return 404 when Cloudflare serves the SPA fallback", async () => {
  const env = {
    ASSETS: {
      async fetch(request) {
        const url = new URL(request.url);
        if (url.pathname === "/robots.txt") {
          if (request.headers.has("If-None-Match")) return new Response(null, { status: 304, headers: { ETag: '"robots"' } });
          return new Response("User-agent: *", { status: 200, headers: { "Content-Type": "text/plain", ETag: '"robots"' } });
        }
        if (request.headers.has("If-None-Match")) return new Response(null, { status: 304, headers: { ETag: '"index"' } });
        return new Response(request.method === "HEAD" ? null : "<!doctype html><title>PLU-Lumina</title>", {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8", ETag: '"index"' },
        });
      },
    },
  };
  for (const method of ["GET", "HEAD"]) {
    for (const path of ["/opengraph.jpg", "/missing.png"]) {
      const res = await worker.fetch(new Request("https://plu-lumina-app.pages.dev" + path, { method }), env);
      assert.equal(res.status, 404);
      assert.match(res.headers.get("content-type") || "", /text\/plain/);
      assert.equal(res.headers.get("x-robots-tag"), "noindex, nofollow");
      assert.match(res.headers.get("content-security-policy") || "", /frame-ancestors/);
    }
  }
  const conditional = await worker.fetch(new Request("https://plu-lumina-app.pages.dev/opengraph.jpg", {
    headers: { "If-None-Match": '"index"' },
  }), env);
  assert.equal(conditional.status, 404);

  const index = await worker.fetch(new Request("https://plu-lumina-app.pages.dev/index.html"), env);
  assert.equal(index.status, 200);
  const existing = await worker.fetch(new Request("https://plu-lumina-app.pages.dev/robots.txt", {
    headers: { "If-None-Match": '"robots"' },
  }), env);
  assert.equal(existing.status, 304);
});

test("isFileAsset excludes HTML paths and includes other file assets", () => {
  assert.equal(isFileAsset("/x.html"), false);
  assert.equal(isFileAsset("/index.html"), false);
  assert.equal(isFileAsset("/docs/page.HTML"), false);
  assert.equal(isFileAsset("/opengraph.jpg"), true);
  assert.equal(isFileAsset("/shield"), false);
});

test("a real HTML file other than index returns 200 with its content", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "lumina-html-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const html = "<!doctype html><title>Privacy fixture</title><body>Privacy fixture content</body>";
  await writeFile(path.join(dir, "privacy.html"), html);
  const env = {
    ASSETS: {
      async fetch(request) {
        const url = new URL(request.url);
        if (url.pathname === "/privacy.html") {
          if (request.headers.get("If-None-Match") === '"privacy"') {
            return new Response(null, { status: 304, headers: { ETag: '"privacy"' } });
          }
          return new Response(request.method === "HEAD" ? null : await readFile(path.join(dir, "privacy.html"), "utf8"), {
            status: 200,
            headers: { "Content-Type": "text/html; charset=utf-8", ETag: '"privacy"' },
          });
        }
        return new Response("<!doctype html><title>PLU-Lumina</title>", {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      },
    },
  };

  const res = await worker.fetch(new Request("https://plu-lumina-app.pages.dev/privacy.html"), env);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(await res.text(), html);
  assert.match(res.headers.get("content-security-policy") || "", /frame-ancestors/);

  const head = await worker.fetch(new Request("https://plu-lumina-app.pages.dev/privacy.html", { method: "HEAD" }), env);
  assert.equal(head.status, 200);

  const conditional = await worker.fetch(new Request("https://plu-lumina-app.pages.dev/privacy.html", {
    headers: { "If-None-Match": '"privacy"' },
  }), env);
  assert.equal(conditional.status, 304);

  const missing = await worker.fetch(new Request("https://plu-lumina-app.pages.dev/missing.png"), env);
  assert.equal(missing.status, 404);
});
