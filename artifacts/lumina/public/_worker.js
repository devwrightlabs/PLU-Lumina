// Cloudflare Pages advanced-mode worker for plu-lumina-app.
// Lives in artifacts/lumina/public so Vite copies it to dist/public/_worker.js.
// /api/* and /health are proxied to the plu-lumina Worker (UPSTREAM service binding,
// or the workers.dev origin when that binding is absent). Everything else is static assets.
// /validation-key.txt is never served as the SPA HTML shell.

const UPSTREAM_ORIGIN = "https://plu-lumina.devwrightlabs.workers.dev";

const CSP =
  "default-src 'self'; script-src 'self' https://sdk.minepi.com; connect-src 'self' https://socialchain.app https://sdk.minepi.com; img-src 'self' data: https:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; frame-ancestors 'self' https://*.pinet.com https://*.minepi.com https://*.piappengine.com https://*.staging.piappengine.com; base-uri 'self'; form-action 'self'";

const PERMISSIONS_POLICY = "camera=(), microphone=(), geolocation=()";

const PLAIN = { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

// Every client route declared in artifacts/lumina/src/App.tsx.
const SPA_ROUTES = new Set([
  "/",
  "/shield",
  "/watchtower",
  "/portfolio",
  "/history",
  "/studio",
  "/support",
  "/pro",
  "/terms",
  "/privacy",
  "/refund",
  "/admin/features",
]);

function isApiPath(pathname) {
  return pathname === "/api" || pathname.startsWith("/api/") || pathname === "/health" || pathname.startsWith("/health/");
}

function isAssetPath(pathname) {
  const last = pathname.split("/").pop() || "";
  return last.includes(".");
}

export function isFileAsset(pathname) {
  return isAssetPath(pathname) && !pathname.toLowerCase().endsWith(".html");
}

function normalizePath(pathname) {
  if (pathname.length > 1 && pathname.endsWith("/")) return pathname.slice(0, -1);
  return pathname || "/";
}

function isKnownSpaRoute(pathname) {
  return SPA_ROUTES.has(normalizePath(pathname));
}

function applySecurityHeaders(headers) {
  headers.delete("X-Frame-Options");
  headers.set("Content-Security-Policy", CSP);
  if (!headers.has("Referrer-Policy")) headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  if (!headers.has("X-Content-Type-Options")) headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Permissions-Policy", PERMISSIONS_POLICY);
  return headers;
}

function plain(body, status) {
  return new Response(body, { status, headers: { ...PLAIN } });
}

function looksLikeHtml(text, contentType) {
  const ct = (contentType || "").toLowerCase();
  if (ct.includes("text/html")) return true;
  const start = text.trimStart().slice(0, 32).toLowerCase();
  return start.startsWith("<!doctype") || start.startsWith("<html");
}

function configuredValidationKey(env) {
  const raw = env && (env.PI_VALIDATION_KEY || env.VALADATIONKEYTXT);
  if (typeof raw !== "string") return "";
  return raw.trim();
}

async function readPlainIfPresent(response) {
  if (!response || response.status !== 200) return null;
  const contentType = response.headers.get("content-type") || "";
  const text = await response.text();
  if (!text.trim() || looksLikeHtml(text, contentType)) return null;
  if (contentType && !contentType.toLowerCase().includes("text/plain") && !contentType.toLowerCase().includes("text/")) return null;
  return text;
}

async function serveValidationKey(request, env, url) {
  const fromEnv = configuredValidationKey(env);
  if (fromEnv) return plain(fromEnv, 200);

  if (env && env.ASSETS && typeof env.ASSETS.fetch === "function") {
    const assetRes = await env.ASSETS.fetch(request);
    if (assetRes.status !== 404) {
      const text = await readPlainIfPresent(assetRes);
      if (text !== null) return plain(text, 200);
    }
  }

  try {
    let upstreamRes;
    if (env && env.UPSTREAM && typeof env.UPSTREAM.fetch === "function") {
      upstreamRes = await env.UPSTREAM.fetch(request);
    } else {
      upstreamRes = await fetch(UPSTREAM_ORIGIN + url.pathname + url.search, { method: "GET", redirect: "manual" });
    }
    const text = await readPlainIfPresent(upstreamRes);
    if (text !== null) return plain(text, 200);
  } catch {
    // Upstream unavailable: fall through to the explicit not-configured response.
  }

  return plain("validation-key.txt not configured", 404);
}

async function proxyApi(request, env, url) {
  if (env && env.UPSTREAM && typeof env.UPSTREAM.fetch === "function") {
    return env.UPSTREAM.fetch(request);
  }
  const target = UPSTREAM_ORIGIN + url.pathname + url.search;
  const forwardHeaders = new Headers(request.headers);
  forwardHeaders.delete("host");
  const init = {
    method: request.method,
    headers: forwardHeaders,
    redirect: "manual",
  };
  if (request.method !== "GET" && request.method !== "HEAD") {
    init.body = request.body;
    init.duplex = "half";
  }
  return fetch(target, init);
}

async function indexResponse(request, env, url, status) {
  const indexUrl = new URL("/index.html", url.origin);
  // Do not forward conditional validators. A matching ETag makes ASSETS return
  // an empty 304, and rewriting that to 200 produced a blank white page on reload.
  const assetRes = await env.ASSETS.fetch(
    new Request(indexUrl, { method: request.method === "HEAD" ? "HEAD" : "GET" }),
  );
  const headers = applySecurityHeaders(new Headers(assetRes.headers));
  headers.set("Content-Type", "text/html; charset=utf-8");
  if (status === 404) headers.set("X-Robots-Tag", "noindex, nofollow");
  else headers.delete("X-Robots-Tag");
  // Never turn an empty 304 into a 200 with no body.
  if (assetRes.status === 304) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(assetRes.body, { status, headers });
}

async function serveAssets(request, env, url) {
  if (!env || !env.ASSETS || typeof env.ASSETS.fetch !== "function") {
    return new Response("Not Found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }

  const wantsHtml = request.method === "GET" || request.method === "HEAD";
  const extensionless = !isAssetPath(url.pathname);

  if (wantsHtml && extensionless) {
    if (isKnownSpaRoute(url.pathname)) return indexResponse(request, env, url, 200);
    // Unknown client route: branded SPA 404 page, but a real HTTP 404 (no soft-404).
    return indexResponse(request, env, url, 404);
  }

  const checkMissingAsset = isFileAsset(url.pathname);
  let assetRes = await env.ASSETS.fetch(request);
  // A conditional 304 can refer to Cloudflare's SPA fallback. Refetch to identify it.
  if (checkMissingAsset && assetRes.status === 304) {
    const unconditional = new Request(request, { headers: new Headers(request.headers) });
    unconditional.headers.delete("If-None-Match");
    unconditional.headers.delete("If-Modified-Since");
    const full = await env.ASSETS.fetch(unconditional);
    if ((full.headers.get("Content-Type") || "").toLowerCase().includes("text/html") || full.status !== 200) {
      assetRes = full;
    } else if (full.body) {
      await full.body.cancel();
    }
  }
  // Cloudflare Pages returns the SPA HTML shell for missing static files.
  if (checkMissingAsset && assetRes.status === 200 && (assetRes.headers.get("Content-Type") || "").toLowerCase().includes("text/html")) {
    if (assetRes.body) await assetRes.body.cancel();
    const missingHeaders = applySecurityHeaders(new Headers({
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
    }));
    return new Response(request.method === "HEAD" ? null : "Not Found", { status: 404, headers: missingHeaders });
  }
  const headers = applySecurityHeaders(new Headers(assetRes.headers));
  if (normalizePath(url.pathname) === "/favicon.ico" && assetRes.status === 200) {
    headers.set("Content-Type", "image/x-icon");
  }
  if (normalizePath(url.pathname) === "/sitemap.xml" && assetRes.status === 200) {
    headers.set("Content-Type", "application/xml; charset=utf-8");
  }
  if (normalizePath(url.pathname) === "/manifest.json" && assetRes.status === 200) {
    headers.set("Content-Type", "application/manifest+json; charset=utf-8");
  }
  if ((normalizePath(url.pathname) === "/icon-192.png" || normalizePath(url.pathname) === "/icon-512.png") && assetRes.status === 200) {
    headers.set("Content-Type", "image/png");
  }
  if (normalizePath(url.pathname) === "/robots.txt" && assetRes.status === 200) {
    headers.set("Content-Type", "text/plain; charset=utf-8");
  }
  return new Response(assetRes.body, { status: assetRes.status, statusText: assetRes.statusText, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/validation-key.txt") return serveValidationKey(request, env, url);
    if (isApiPath(url.pathname)) return proxyApi(request, env, url);
    return serveAssets(request, env, url);
  },
};
