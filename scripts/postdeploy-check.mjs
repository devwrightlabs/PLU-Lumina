#!/usr/bin/env node
// Read-only smoke check after deploying PLU-Lumina.
// Usage: node scripts/postdeploy-check.mjs https://plu-lumina-app.pages.dev
import { pathToFileURL } from "node:url";

export const ROUTES = ["/", "/shield", "/studio", "/portfolio", "/pro", "/support", "/terms", "/privacy", "/refund"];

export async function checkDeployment(baseUrl, log = console.log) {
  const base = new URL(baseUrl);
  if (!["http:", "https:"].includes(base.protocol)) throw new Error("Base URL must use http or https");
  let failed = 0;
  const checks = [
    { route: "/nonexistent-404", status: 404 },
    ...ROUTES.map((route) => ({ route, status: 200 })),
  ];
  for (const { route, status } of checks) {
    try {
      const response = await fetch(new URL(route, base), {
        method: "GET",
        redirect: "manual",
        headers: { "cache-control": "no-cache" },
        signal: AbortSignal.timeout(15000),
      });
      await response.arrayBuffer();
      const errors = [];
      if (response.status !== status) errors.push("expected HTTP " + status + ", got " + response.status);
      if (status === 404 && response.headers.get("x-robots-tag") !== "noindex, nofollow") {
        errors.push("expected X-Robots-Tag: noindex, nofollow, got " + (response.headers.get("x-robots-tag") ?? "none"));
      }
      const csp = response.headers.get("content-security-policy") || "";
      const frameAncestors = csp.split(";").map((d) => d.trim()).find((d) => /^frame-ancestors\s+\S/i.test(d));
      if (!frameAncestors) errors.push("Content-Security-Policy frame-ancestors is missing");
      if (errors.length > 0) throw new Error(errors.join("; "));
      log("PASS " + route + " HTTP " + response.status);
    } catch (error) {
      failed++;
      log("FAIL " + route + ": " + (error instanceof Error ? error.message : String(error)));
    }
  }
  log(failed ? "Post-deploy check failed: " + failed + " of " + checks.length : "Post-deploy check passed: " + checks.length + " routes");
  return failed === 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw new Error("Usage: node scripts/postdeploy-check.mjs <base-url>");
    if (!(await checkDeployment(process.argv[2]))) process.exitCode = 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
