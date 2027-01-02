import test from "node:test";
import assert from "node:assert/strict";
import { readFile, access } from "node:fs/promises";
import http from "node:http";
import { checkDeployment, ROUTES, STATIC_CONTENT_TYPES } from "../../../scripts/postdeploy-check.mjs";

test("Pages routes invoke the worker except for built assets, icons, and images", async () => {
  const routes = JSON.parse(await readFile(new URL("../public/_routes.json", import.meta.url), "utf8"));
  const iconsAndImages = ["/favicon.ico","/favicon.svg","/file.svg","/globe.svg","/next.svg","/vercel.svg","/window.svg","/icon-192.png","/icon-512.png","/og-image.png","/opengraph.jpg"];
  assert.deepEqual(routes, { version: 1, include: ["/*"], exclude: ["/assets/*", ...iconsAndImages] });
  for (const path of iconsAndImages) await access(new URL("../public" + path, import.meta.url));
  for (const path of ["/validation-key.txt", "/api/features", "/nonexistent-404", "/manifest.json", "/sitemap.xml"]) {
    assert.equal(routes.exclude.includes(path), false, path + " must invoke the worker");
  }
  // Excluded static assets still receive security headers from _headers.
  const headers = await readFile(new URL("../public/_headers", import.meta.url), "utf8");
  assert.match(headers, /^\/\*\r?\n/);
  for (const header of ["Content-Security-Policy:.*frame-ancestors", "X-Content-Type-Options:", "Referrer-Policy:", "Permissions-Policy:"]) {
    assert.match(headers, new RegExp(header));
  }
});

test("post-deploy check passes for correct responses and fails for incorrect ones", async () => {
  let mode = "ok";
  const server = http.createServer((req, res) => {
    const missing = req.url === "/nonexistent-404";
    const headers = { "content-security-policy": "default-src 'self'; frame-ancestors 'self'" };
    if (missing && mode !== "robots") headers["x-robots-tag"] = "noindex, nofollow";
    if (mode === "csp" && req.url === "/portfolio") headers["content-security-policy"] = "default-src 'self'";
    const status = missing && mode !== "404" ? 404 : mode === "route" && req.url === "/support" ? 500 : 200;
    if (Object.hasOwn(STATIC_CONTENT_TYPES, req.url)) {
      headers["content-type"] = mode === "content-type" && req.url === "/favicon.ico" ? "text/html" : STATIC_CONTENT_TYPES[req.url];
      headers["x-content-type-options"] = "nosniff";
    }
    res.writeHead(status, headers);
    res.end("test");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const base = "http://127.0.0.1:" + server.address().port;
    const lines = [];
    assert.equal(await checkDeployment(base, (line) => lines.push(line)), true);
    assert.equal(lines.filter((line) => line.startsWith("PASS ")).length, ROUTES.length + 1 + Object.keys(STATIC_CONTENT_TYPES).length);
    for (mode of ["404", "robots", "csp", "route", "content-type"]) {
      assert.equal(await checkDeployment(base, () => {}), false, mode);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
