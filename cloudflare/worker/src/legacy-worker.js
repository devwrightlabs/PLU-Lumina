function contentTypeForPath(pathname) {
  const lower = pathname.toLowerCase();
  if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript; charset=utf-8";
  if (lower.endsWith(".css")) return "text/css; charset=utf-8";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".ico")) return "image/x-icon";
  if (lower.endsWith(".json")) return "application/json; charset=utf-8";
  if (lower.endsWith(".woff2")) return "font/woff2";
  if (lower.endsWith(".txt")) return "text/plain; charset=utf-8";
  return "text/html; charset=utf-8";
}

function hasFileExtension(pathname) {
  const lastSegment = pathname.split("/").pop() ?? "";
  return lastSegment.includes(".");
}

async function serveStaticWithContentType(request, env, url) {
  if (!env.ASSETS) {
    return new Response("Static assets binding unavailable", {
      status: 500,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  const spaRoutes = new Set(["/", "/shield", "/watchtower", "/portfolio", "/history", "/studio", "/support", "/pro", "/terms", "/privacy", "/refund", "/admin/features"]);
  const normalizedPath = url.pathname.length > 1 && url.pathname.endsWith("/") ? url.pathname.slice(0, -1) : url.pathname;
  const isSpaRoute = !hasFileExtension(url.pathname);
  const unknownClientRoute = isSpaRoute && !spaRoutes.has(normalizedPath);
  // Cloudflare Static Assets redirects /index.html -> / (307); fetch "/" for SPA routes
  // and let single-page-application handling serve index.html directly with HTTP 200.
  const targetUrl = isSpaRoute ? new URL("/", url.origin) : url;
  let assetRes = await env.ASSETS.fetch(new Request(targetUrl.toString(), request));

  if (assetRes.status === 404 && !isSpaRoute) {
    return new Response("Not Found", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  const headers = new Headers(assetRes.headers);
  const ct = isSpaRoute ? "text/html; charset=utf-8" : contentTypeForPath(url.pathname);
  headers.set("Content-Type", ct);

  // PiNet framing + Pi SDK CSP. Never send X-Frame-Options.
  headers.delete("X-Frame-Options");
  headers.set(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self' https://sdk.minepi.com; connect-src 'self' https://socialchain.app https://sdk.minepi.com; img-src 'self' data: https:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; frame-ancestors 'self' https://*.pinet.com https://*.minepi.com https://*.piappengine.com https://*.staging.piappengine.com; base-uri 'self'; form-action 'self'",
  );
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (url.pathname === "/favicon.ico") headers.set("Content-Type", "image/x-icon");

  if (isSpaRoute || url.pathname.endsWith(".html")) {
    headers.set("Cache-Control", "no-store");
  } else if (url.pathname.startsWith("/assets/")) {
    headers.set("Cache-Control", "public, max-age=31536000, immutable");
  }

  return new Response(assetRes.body, {
    status: unknownClientRoute ? 404 : assetRes.status,
    statusText: unknownClientRoute ? "Not Found" : assetRes.statusText,
    headers,
  });
}

function base64UrlEncode(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(str) {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function importHmacKey(secret) {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

async function signJwt(payload, secret) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(new TextEncoder().encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const body = base64UrlEncode(
    new TextEncoder().encode(JSON.stringify({ ...payload, iss: "lumina", iat: now, exp: now + 86400 })),
  );
  const signingInput = `${header}.${body}`;
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(signingInput));
  return `${signingInput}.${base64UrlEncode(new Uint8Array(sig))}`;
}

async function verifyJwt(token, secret) {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Malformed token");
  const [header, body, sig] = parts;
  const key = await importHmacKey(secret);
  const valid = await crypto.subtle.verify(
    "HMAC",
    key,
    base64UrlDecode(sig),
    new TextEncoder().encode(`${header}.${body}`),
  );
  if (!valid) throw new Error("Invalid signature");
  const payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(body)));
  if (payload.iss !== "lumina") throw new Error("Invalid issuer");
  if (typeof payload.exp === "number" && payload.exp < Math.floor(Date.now() / 1000)) {
    throw new Error("Token expired");
  }
  if (typeof payload.uid === "string" && payload.uid.startsWith("sandbox_")) throw new Error("Demo session is no longer valid");
  return payload;
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    },
  });
}

async function ensureUser(db, piUid, username) {
  const existing = await db.prepare("SELECT * FROM users WHERE pi_uid = ?").bind(piUid).first();
  if (existing) return existing;
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await db
    .prepare(
      "INSERT INTO users (id, pi_uid, username, is_verified, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)",
    )
    .bind(id, piUid, username || `pi_${piUid.slice(0, 10)}`, now, now)
    .run();
  return db.prepare("SELECT * FROM users WHERE id = ?").bind(id).first();
}

async function requireAuth(request, env) {
  const auth = request.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) {
    return { error: json({ error: "Missing authorization token", code: "UNAUTHORIZED" }, 401) };
  }
  const secret = env.LUMINA_JWT_SECRET;
  if (!secret) {
    return { error: json({ error: "Server misconfiguration" }, 500) };
  }
  try {
    const user = await verifyJwt(auth.slice(7), secret);
    return { user };
  } catch {
    return { error: json({ error: "Invalid or expired token", code: "UNAUTHORIZED" }, 401) };
  }
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization",
        },
      });
    }

    const url = new URL(request.url);
    const rawPath = url.pathname;
    const apiPath = rawPath.startsWith("/api/") ? rawPath.slice(4) : rawPath;
    const isApi = rawPath.startsWith("/api/") || rawPath.startsWith("/v1/") || rawPath === "/healthz";

    if (!isApi) {
      return serveStaticWithContentType(request, env, url);
    }

    if ((request.method === "GET" || request.method === "HEAD") && apiPath === "/healthz") {
      return json({ status: "ok", runtime: "cloudflare-workers", db: "d1" });
    }

    if ((request.method === "GET" || request.method === "HEAD") && apiPath === "/v1/system/status") {
      return json({
        ok: true,
        sandboxDemo: false,
        timestamp: new Date().toISOString(),
      });
    }

    if (request.method === "POST" && apiPath === "/v1/auth/pi") {
      const body = await request.json().catch(() => ({}));
      const accessToken = body && typeof body.accessToken === "string" ? body.accessToken.trim() : "";
      if (!accessToken) {
        return json({ error: "accessToken is required" }, 400);
      }
      // Pi Platform GET /v2/me. Trust only uid and username from that response.
      let piUser = null;
      try {
        const configured = String(env.PI_API_URL || env.PI_AUTH_ME_URL || "https://api.minepi.com").replace(/\/+$/, "");
        const meUrl = configured.endsWith("/v2/me") ? configured : `${configured}/v2/me`;
        const piRes = await fetch(meUrl, {
          method: "GET",
          headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
          signal: AbortSignal.timeout(8000),
        });
        if (piRes.ok) {
          const payload = await piRes.json().catch(() => null);
          if (
            payload && typeof payload === "object" &&
            typeof payload.uid === "string" && payload.uid.length > 0 &&
            typeof payload.username === "string" && payload.username.length > 0
          ) {
            piUser = { uid: payload.uid, username: payload.username };
          }
        }
      } catch {
        piUser = null;
      }
      if (!piUser) {
        return json({ error: "Pi Network could not verify the access token" }, 401);
      }
      await ensureUser(env.DB, piUser.uid, piUser.username);
      const jwt = await signJwt({ uid: piUser.uid, username: piUser.username }, env.LUMINA_JWT_SECRET);
      return json({ jwt, uid: piUser.uid, username: piUser.username });
    }

    // Removed custody endpoints. Any method on these paths returns 410 Gone.
    const removedCustody =
      /^\/v1\/payments\/[^/]+\/(approve|complete)$/.test(apiPath) ||
      /^\/v1\/users\/[^/]+\/(balance|payments)$/.test(apiPath) ||
      apiPath === "/v1/withdrawals";
    if (removedCustody) {
      return json({ error: "Gone", code: "CUSTODY_REMOVED" }, 410);
    }

    // Removed unverified demo endpoints.
    if (apiPath === "/v1/auth/sandbox-demo" || apiPath === "/v1/sandbox/seed-deposit") {
      return json({ error: "Not Found" }, 404);
    }

    const authRes = await requireAuth(request, env);
    if (authRes.error) return authRes.error;
    const caller = authRes.user;

    if (request.method === "GET" && apiPath === "/v1/me") {
      const existing = await env.DB.prepare("SELECT * FROM users WHERE pi_uid = ?").bind(caller.uid).first();
      const row = existing ?? (await ensureUser(env.DB, caller.uid, caller.username));
      return json(
        {
          user: {
            id: row.id,
            piUid: row.pi_uid,
            username: row.username,
            walletAddress: row.wallet_address,
            isVerified: Boolean(row.is_verified),
            createdAt: row.created_at,
            updatedAt: row.updated_at,
          },
        },
        existing ? 200 : 201,
      );
    }

    return json({ error: "Not Found" }, 404);
  },
};
