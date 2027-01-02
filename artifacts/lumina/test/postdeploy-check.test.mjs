import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import http from "node:http";
import { checkDeployment, ROUTES } from "../../../scripts/postdeploy-check.mjs";

test("Pages routes invoke the worker except for built assets", async () => {
  const routes = JSON.parse(await readFile(new URL("../public/_routes.json", import.meta.url), "utf8"));
  assert.deepEqual(routes, { version: 1, include: ["/*"], exclude: ["/assets/*"] });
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
    res.writeHead(status, headers);
    res.end("test");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const base = "http://127.0.0.1:" + server.address().port;
    const lines = [];
    assert.equal(await checkDeployment(base, (line) => lines.push(line)), true);
    assert.equal(lines.filter((line) => line.startsWith("PASS ")).length, ROUTES.length + 1);
    for (mode of ["404", "robots", "csp", "route"]) {
      assert.equal(await checkDeployment(base, () => {}), false, mode);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
