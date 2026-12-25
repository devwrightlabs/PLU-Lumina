const DEPOSIT_DISABLED_MESSAGE =
  "New real Pi deposits are paused while withdrawal verification is underway. Existing balances and sandbox demo withdrawals are active.";

const SCALE = 10_000_000n;
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const ED25519_PUBLIC_KEY_VERSION = 6 << 3; // 48 ('G')

function decodeBase32(input) {
  let bits = 0;
  let value = 0;
  const out = [];
  for (let i = 0; i < input.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(input[i]);
    if (idx === -1) return null;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >>> bits) & 0xff);
    }
  }
  return new Uint8Array(out);
}

function crc16XModem(data) {
  let crc = 0x0000;
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i] << 8;
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc;
}

function isValidPiWalletAddress(address) {
  if (typeof address !== "string" || !/^G[A-Z2-7]{55}$/.test(address)) return false;
  const decoded = decodeBase32(address);
  if (!decoded || decoded.length !== 35) return false;
  if (decoded[0] !== ED25519_PUBLIC_KEY_VERSION) return false;
  const payload = decoded.subarray(0, 33);
  const expectedCrc = decoded[33] | (decoded[34] << 8);
  return crc16XModem(payload) === expectedCrc;
}

function decimalToScaled(val) {
  const s = typeof val === "number" ? val.toFixed(7) : String(val).trim();
  const neg = s.startsWith("-");
  const clean = neg ? s.slice(1) : s;
  const [intPart = "0", fracPart = ""] = clean.split(".");
  const paddedFrac = (fracPart + "0000000").slice(0, 7);
  const res = BigInt(intPart || "0") * SCALE + BigInt(paddedFrac || "0");
  return neg ? -res : res;
}

function scaledToNumber(v) {
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const intPart = abs / SCALE;
  const fracPart = String(abs % SCALE).padStart(7, "0").replace(/0+$/, "");
  const numStr = fracPart ? `${intPart}.${fracPart}` : `${intPart}`;
  return Number(neg ? `-${numStr}` : numStr);
}

function scaledToDecimalString(v) {
  const abs = v < 0n ? 0n : v;
  const intPart = abs / SCALE;
  const fracPart = String(abs % SCALE).padStart(7, "0");
  return `${intPart}.${fracPart}`;
}

function randomHex(byteLen) {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
}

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

async function creditUserBalance(db, piUid, microsNum) {
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO user_balances (pi_uid, available_micros, updated_at)
       VALUES (?1, ?2, ?3)
       ON CONFLICT(pi_uid) DO UPDATE SET
         available_micros = user_balances.available_micros + excluded.available_micros,
         updated_at = excluded.updated_at`,
    )
    .bind(piUid, microsNum, now)
    .run();
}

async function computeUserBalance(db, piUid) {
  const payments = await db
    .prepare("SELECT amount_pi FROM payments WHERE pi_uid = ? AND status = 'confirmed'")
    .bind(piUid)
    .all();

  let totalDepositedScaled = 0n;
  for (const row of payments.results ?? []) {
    totalDepositedScaled += decimalToScaled(row.amount_pi);
  }

  const withdrawals = await db
    .prepare("SELECT amount, status FROM withdrawals WHERE pi_uid = ?")
    .bind(piUid)
    .all();

  let totalWithdrawnScaled = 0n;
  let pendingWithdrawalsScaled = 0n;
  for (const row of withdrawals.results ?? []) {
    const amt = decimalToScaled(row.amount);
    if (row.status === "completed") totalWithdrawnScaled += amt;
    else if (row.status === "pending" || row.status === "processing") pendingWithdrawalsScaled += amt;
  }

  const ledger = await db
    .prepare("SELECT available_micros FROM user_balances WHERE pi_uid = ?")
    .bind(piUid)
    .first();

  const availableScaled = ledger ? BigInt(ledger.available_micros) : 0n;

  return {
    piUid,
    totalDeposited: scaledToNumber(totalDepositedScaled),
    totalWithdrawn: scaledToNumber(totalWithdrawnScaled),
    pendingWithdrawals: scaledToNumber(pendingWithdrawalsScaled),
    availableBalance: scaledToNumber(availableScaled > 0n ? availableScaled : 0n),
  };
}

function mapWithdrawal(row) {
  if (!row) return null;
  return {
    id: row.id,
    piUid: row.pi_uid,
    destinationAddress: row.destination_address,
    amount: row.amount,
    currency: row.currency,
    status: row.status,
    txid: row.txid,
    piPaymentId: row.pi_payment_id,
    idempotencyKey: row.idempotency_key,
    errorMessage: row.error_message,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapPayment(row) {
  if (!row) return null;
  return {
    id: row.id,
    piPaymentId: row.pi_payment_id,
    userId: row.user_id,
    piUid: row.pi_uid,
    amountPi: row.amount_pi,
    memo: row.memo,
    status: row.status,
    piTxid: row.pi_txid,
    sorobanTxHash: row.soroban_tx_hash,
    sorobanError: row.soroban_error,
    contractAddress: row.contract_address,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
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

    const depositsEnabled = env.PI_DEPOSITS_ENABLED === "true";
    // Sandbox demo endpoints are hard-disabled if LUMINA_SANDBOX !== "true" OR real deposits are enabled.
    const sandboxDemo = env.LUMINA_SANDBOX === "true" && !depositsEnabled;

    if ((request.method === "GET" || request.method === "HEAD") && apiPath === "/healthz") {
      return json({ status: "ok", runtime: "cloudflare-workers", db: "d1" });
    }

    if ((request.method === "GET" || request.method === "HEAD") && apiPath === "/v1/system/status") {
      return json({
        ok: true,
        depositsEnabled,
        withdrawalsEnabled: true,
        sandboxDemo,
        depositNotice: depositsEnabled ? null : DEPOSIT_DISABLED_MESSAGE,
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

    // Sandbox Demo sign-in: ALWAYS mints a brand-new server-side random sandbox_* UID (ignores any client uid/piUid)
    if (request.method === "POST" && apiPath === "/v1/auth/sandbox-demo") {
      if (!sandboxDemo) {
        return json({ error: "SANDBOX_DISABLED", message: "Sandbox demo sign-in is disabled." }, 403);
      }
      const freshHex = randomHex(8);
      const serverUid = `sandbox_${freshHex}`;
      const username = `demo_${freshHex.slice(0, 6)}`;
      await ensureUser(env.DB, serverUid, username);
      const jwt = await signJwt({ uid: serverUid, username }, env.LUMINA_JWT_SECRET);
      return json({ jwt, uid: serverUid, username, sandboxDemo: true });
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

    const payMatch = apiPath.match(/^\/v1\/payments\/([^/]+)\/(approve|complete)$/);
    if (request.method === "POST" && payMatch) {
      if (!depositsEnabled) {
        return json(
          {
            error: "DEPOSITS_DISABLED",
            message: DEPOSIT_DISABLED_MESSAGE,
          },
          503,
        );
      }
      return json({ error: "Live deposit processing requires PI_API_KEY configuration" }, 503);
    }

    // POST /v1/sandbox/seed-deposit — strictly sandbox_* UIDs & sandboxDemo mode only
    if (request.method === "POST" && apiPath === "/v1/sandbox/seed-deposit") {
      if (!sandboxDemo) {
        return json({ error: "SANDBOX_DISABLED", message: "Sandbox seeding is disabled." }, 403);
      }
      if (typeof caller.uid !== "string" || !caller.uid.startsWith("sandbox_")) {
        return json({ error: "FORBIDDEN", message: "Sandbox seeding is restricted to sandbox demo accounts." }, 403);
      }
      const body = await request.json().catch(() => ({}));
      const amt = body.amount !== undefined ? Number(body.amount) : 25;
      if (!Number.isFinite(amt) || amt <= 0 || amt > 10000) {
        return json({ error: "INVALID_AMOUNT", message: "amount must be between 0.0000001 and 10000" }, 400);
      }
      const scaled = decimalToScaled(amt);
      if (scaled <= 0n) {
        return json({ error: "INVALID_AMOUNT", message: "amount is too small" }, 400);
      }

      const user = await ensureUser(env.DB, caller.uid, caller.username);
      const id = crypto.randomUUID();
      const shortHex = id.replace(/-/g, "").slice(0, 16);
      const piPaymentId = `sandbox_dep_${shortHex}`;
      const piTxid = `sandbox_dep_tx_${shortHex}`;
      const now = new Date().toISOString();
      const scaledStr = scaledToDecimalString(scaled);

      await env.DB.prepare(
        `INSERT INTO payments (id, pi_payment_id, user_id, pi_uid, amount_pi, memo, status, pi_txid, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'confirmed', ?, ?, ?)`,
      )
        .bind(id, piPaymentId, user.id, caller.uid, scaledStr, "Sandbox test Pi deposit", piTxid, now, now)
        .run();

      await creditUserBalance(env.DB, caller.uid, Number(scaled));

      const row = await env.DB.prepare("SELECT * FROM payments WHERE id = ?").bind(id).first();
      const balance = await computeUserBalance(env.DB, caller.uid);
      return json({ payment: mapPayment(row), balance }, 201);
    }

    const userPayMatch = apiPath.match(/^\/v1\/users\/([^/]+)\/payments$/);
    if (request.method === "GET" && userPayMatch) {
      const requestedUid = decodeURIComponent(userPayMatch[1]);
      if (requestedUid !== caller.uid) {
        return json({ error: "Forbidden: cannot access another user's payments", code: "FORBIDDEN" }, 403);
      }
      const rows = await env.DB.prepare(
        "SELECT * FROM payments WHERE pi_uid = ? ORDER BY created_at DESC LIMIT 50",
      )
        .bind(requestedUid)
        .all();
      return json({ payments: (rows.results ?? []).map(mapPayment) });
    }

    const userBalMatch = apiPath.match(/^\/v1\/users\/([^/]+)\/balance$/);
    if (request.method === "GET" && userBalMatch) {
      const requestedUid = decodeURIComponent(userBalMatch[1]);
      if (requestedUid !== caller.uid) {
        return json({ error: "Forbidden: cannot access another user's balance", code: "FORBIDDEN" }, 403);
      }
      const balance = await computeUserBalance(env.DB, requestedUid);
      return json(balance);
    }

    if (request.method === "GET" && apiPath === "/v1/withdrawals") {
      const rows = await env.DB.prepare(
        "SELECT * FROM withdrawals WHERE pi_uid = ? ORDER BY created_at DESC LIMIT 100",
      )
        .bind(caller.uid)
        .all();
      return json({ withdrawals: (rows.results ?? []).map(mapWithdrawal) });
    }

    // POST /v1/withdrawals — strict StrKey validation + single atomic conditional UPDATE on user_balances
    if (request.method === "POST" && apiPath === "/v1/withdrawals") {
      const body = await request.json().catch(() => ({}));
      const parsedAmount =
        typeof body.amount === "number"
          ? body.amount
          : typeof body.amount === "string" && body.amount.trim() !== ""
            ? Number(body.amount)
            : NaN;

      const MIN_WITHDRAWAL_PI = 0.01;
      const MIN_WITHDRAWAL_SCALED = decimalToScaled(MIN_WITHDRAWAL_PI);

      if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
        return json({ error: "INVALID_AMOUNT", message: "amount must be a positive finite number" }, 400);
      }

      const requestedScaled = decimalToScaled(parsedAmount);
      if (parsedAmount < MIN_WITHDRAWAL_PI || requestedScaled < MIN_WITHDRAWAL_SCALED) {
        return json(
          {
            error: "AMOUNT_BELOW_MINIMUM",
            message: "Minimum withdrawal amount is 0.01 Pi.",
          },
          400,
        );
      }

      const destinationAddress =
        typeof body.destinationAddress === "string" ? body.destinationAddress.trim() : "";
      if (!isValidPiWalletAddress(destinationAddress)) {
        return json(
          {
            error: "INVALID_DESTINATION_ADDRESS",
            message: "Destination must be a valid 56-character Pi/Stellar wallet address starting with G.",
          },
          400,
        );
      }

      const idempotencyKey =
        typeof body.idempotencyKey === "string" && body.idempotencyKey.trim().length > 0
          ? body.idempotencyKey.trim()
          : null;
      const requestedMicrosNum = Number(requestedScaled);

      // 1. Pre-check idempotencyKey before debit
      if (idempotencyKey) {
        const existing = await env.DB.prepare(
          "SELECT * FROM withdrawals WHERE idempotency_key = ?",
        )
          .bind(idempotencyKey)
          .first();
        if (existing) {
          if (existing.pi_uid !== caller.uid) {
            return json({ error: "IDEMPOTENCY_CONFLICT", message: "Idempotency key belongs to another user" }, 409);
          }
          const bal = await computeUserBalance(env.DB, caller.uid);
          return json({
            withdrawal: mapWithdrawal(existing),
            balance: bal,
            idempotentReplay: true,
          });
        }
      }

      // 2. Single atomic conditional debit on user_balances (eliminates concurrent double-spend!)
      const now = new Date().toISOString();
      const debitRes = await env.DB.prepare(
        `UPDATE user_balances
         SET available_micros = available_micros - ?1, updated_at = ?2
         WHERE pi_uid = ?3 AND available_micros >= ?1`,
      )
        .bind(requestedMicrosNum, now, caller.uid)
        .run();

      if ((debitRes.meta?.changes ?? 0) !== 1) {
        const bal = await computeUserBalance(env.DB, caller.uid);
        return json(
          {
            error: "INSUFFICIENT_BALANCE",
            message: "Requested withdrawal exceeds available balance",
            availableBalance: bal.availableBalance,
          },
          409,
        );
      }

      const id = crypto.randomUUID();
      const shortHex = id.replace(/-/g, "");
      const amountStr = scaledToDecimalString(requestedScaled);

      // 3. Insert withdrawal row; on simultaneous duplicate idempotencyKey conflict, atomically refund & replay
      if (sandboxDemo) {
        const txid = `sandbox_a2u_${shortHex.slice(0, 24)}`;
        const piPaymentId = `sandbox_pay_${shortHex.slice(0, 16)}`;
        try {
          await env.DB.prepare(
            `INSERT INTO withdrawals (id, pi_uid, destination_address, amount, currency, status, txid, pi_payment_id, idempotency_key, created_at, updated_at)
             VALUES (?, ?, ?, ?, 'PI', 'completed', ?, ?, ?, ?, ?)`,
          )
            .bind(id, caller.uid, destinationAddress, amountStr, txid, piPaymentId, idempotencyKey, now, now)
            .run();
        } catch (insertErr) {
          // Refund debited micros atomically
          await creditUserBalance(env.DB, caller.uid, requestedMicrosNum);
          if (idempotencyKey) {
            const replay = await env.DB.prepare(
              "SELECT * FROM withdrawals WHERE pi_uid = ? AND idempotency_key = ?",
            )
              .bind(caller.uid, idempotencyKey)
              .first();
            if (replay) {
              const bal = await computeUserBalance(env.DB, caller.uid);
              return json({
                withdrawal: mapWithdrawal(replay),
                balance: bal,
                idempotentReplay: true,
              });
            }
          }
          throw insertErr;
        }

        const created = await env.DB.prepare("SELECT * FROM withdrawals WHERE id = ?").bind(id).first();
        const balAfter = await computeUserBalance(env.DB, caller.uid);
        return json({ withdrawal: mapWithdrawal(created), balance: balAfter }, 201);
      }

      // Live mode without A2U credentials: atomically refund balance and mark failed
      await creditUserBalance(env.DB, caller.uid, requestedMicrosNum);
      const errMsg =
        "Live Pi App-to-User payout credentials (PI_API_KEY / PI_WALLET_PRIVATE_SEED) are not configured. Your balance was not deducted.";
      await env.DB.prepare(
        `INSERT INTO withdrawals (id, pi_uid, destination_address, amount, currency, status, idempotency_key, error_message, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'PI', 'failed', ?, ?, ?, ?)`,
      )
        .bind(id, caller.uid, destinationAddress, amountStr, idempotencyKey, errMsg, now, now)
        .run();
      const failedRow = await env.DB.prepare("SELECT * FROM withdrawals WHERE id = ?").bind(id).first();
      const balAfter = await computeUserBalance(env.DB, caller.uid);
      return json(
        {
          error: "PAYOUT_NOT_CONFIGURED",
          message: errMsg,
          withdrawal: mapWithdrawal(failedRow),
          balance: balAfter,
        },
        503,
      );
    }

    return json({ error: "Not Found" }, 404);
  },
};
