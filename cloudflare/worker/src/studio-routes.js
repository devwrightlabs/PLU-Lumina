// Contract Studio + Lumina Shield/Intel API routes for the PLU-Lumina Cloudflare Worker.
// Ported from artifacts/api-server/src/routes/studio.ts and routes/intel.ts on main (917b3f0).
// Database-backed "saved tokens" endpoints use D1 instead of Postgres/Drizzle.
import {
  buildContractKit,
  parseContractKitLockupDays,
  buildRunKit,
  buildSimplePdf,
  containsSecretKey,
  inspectAddress,
  validateTokenDraft,
  validateWalletPair,
  zipStore,
  guideFromDescription,
  DEFAULT_CONTRACT,
  STARTER_TEMPLATES,
  scoreTokenSafety,
  dryRunLaunch,
} from "../../src/lib/studio-core/src/index.ts";
import { checkHorizonAccount, fetchFeeStats, readChainProgress } from "../../src/artifacts/api-server/src/lib/studio/horizon.ts";
import { runTomlChecks } from "../../src/artifacts/api-server/src/lib/studio/toml-check.ts";
import { runArchitect } from "../../src/artifacts/api-server/src/lib/studio/llm.ts";
import {
  checkShield,
  loadAccount,
  loadLockups,
  loadPayments,
  loadPrice,
  loadWhaleAlerts,
} from "../../src/artifacts/api-server/src/lib/intel/horizon.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...CORS },
  });
}

function file(bytes, type, filename) {
  return new Response(bytes, {
    status: 200,
    headers: { "Content-Type": type, "Content-Disposition": `attachment; filename="${filename}"`, "Cache-Control": "no-store", ...CORS },
  });
}

const guestHits = new Map();
function rateLimit(key, max, windowMs) {
  const now = Date.now();
  const hits = (guestHits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= max) return false;
  hits.push(now);
  guestHits.set(key, hits);
  return true;
}

function asNetwork(value) {
  return value === "mainnet" ? "mainnet" : "testnet";
}

function parseAddresses(value) {
  const list = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[\s,]+/) : [];
  return list.map((item) => inspectAddress(item)).filter((item) => item.ok).map((item) => item.value);
}

const EMPTY_TOKEN = { code: "", issuerName: "", description: "", imageUrl: "", homeDomain: "", supply: "" };

export function isStudioPath(p) {
  return p === "/studio" || p.startsWith("/studio/") || p.startsWith("/intel/");
}

async function readBody(request) {
  if (request.method === "GET" || request.method === "HEAD") return {};
  return await request.json().catch(() => ({}));
}

// ---- D1 helpers for saved tokens (optional sign-in feature) ----
let studioSchemaReady = false;
async function ensureStudioSchema(db) {
  if (studioSchemaReady) return;
  const stmts = [
    `CREATE TABLE IF NOT EXISTS studio_projects (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL DEFAULT 'My tokens', created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
    `CREATE TABLE IF NOT EXISTS studio_wallets (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES studio_projects(id) ON DELETE CASCADE, network TEXT NOT NULL, address TEXT NOT NULL, label TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
    `CREATE TABLE IF NOT EXISTS studio_tokens (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES studio_projects(id) ON DELETE CASCADE, network TEXT NOT NULL, code TEXT NOT NULL DEFAULT '', issuer_name TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '', image_url TEXT NOT NULL DEFAULT '', home_domain TEXT NOT NULL DEFAULT '', supply TEXT NOT NULL DEFAULT '', issuer_address TEXT NOT NULL DEFAULT '', distributor_address TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'draft', public_page INTEGER NOT NULL DEFAULT 0, contract_mode TEXT NOT NULL DEFAULT 'utility', contract_name TEXT NOT NULL DEFAULT 'pi_utility_contract', contract_rate TEXT NOT NULL DEFAULT '10', contract_period TEXT NOT NULL DEFAULT '2592000', created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')))`,
    `CREATE TABLE IF NOT EXISTS studio_token_versions (id TEXT PRIMARY KEY, token_id TEXT NOT NULL REFERENCES studio_tokens(id) ON DELETE CASCADE, version INTEGER NOT NULL, snapshot TEXT NOT NULL, changes TEXT NOT NULL, source TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
    `CREATE TABLE IF NOT EXISTS studio_checks (id TEXT PRIMARY KEY, token_id TEXT NOT NULL REFERENCES studio_tokens(id) ON DELETE CASCADE, kind TEXT NOT NULL, results TEXT NOT NULL, all_passed INTEGER NOT NULL DEFAULT 0, checked_at TEXT NOT NULL DEFAULT (datetime('now')))`,
    `CREATE TABLE IF NOT EXISTS studio_alerts (id TEXT PRIMARY KEY, token_id TEXT NOT NULL REFERENCES studio_tokens(id) ON DELETE CASCADE, kind TEXT NOT NULL, message TEXT NOT NULL, muted INTEGER NOT NULL DEFAULT 0, opened_at TEXT NOT NULL DEFAULT (datetime('now')), resolved_at TEXT)`,
    `CREATE TABLE IF NOT EXISTS studio_ai_turns (id TEXT PRIMARY KEY, user_id TEXT REFERENCES users(id) ON DELETE SET NULL, token_id TEXT REFERENCES studio_tokens(id) ON DELETE SET NULL, provider TEXT NOT NULL, model TEXT NOT NULL, tokens_in INTEGER NOT NULL DEFAULT 0, tokens_out INTEGER NOT NULL DEFAULT 0, outcome TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
    `CREATE INDEX IF NOT EXISTS studio_tokens_project_idx ON studio_tokens (project_id)`,
    `CREATE INDEX IF NOT EXISTS studio_wallets_project_idx ON studio_wallets (project_id)`,
    `CREATE INDEX IF NOT EXISTS studio_versions_token_idx ON studio_token_versions (token_id)`,
    `CREATE INDEX IF NOT EXISTS studio_checks_token_idx ON studio_checks (token_id, checked_at)`,
    `CREATE INDEX IF NOT EXISTS studio_alerts_token_idx ON studio_alerts (token_id, resolved_at)`,
  ];
  await db.batch(stmts.map((s) => db.prepare(s)));
  studioSchemaReady = true;
}

async function ensureUser(db, uid, username) {
  const existing = await db.prepare("SELECT * FROM users WHERE pi_uid = ?").bind(uid).first();
  if (existing) return existing;
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await db.prepare("INSERT INTO users (id, pi_uid, username, is_verified, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)").bind(id, uid, username ?? uid, now, now).run();
  return await db.prepare("SELECT * FROM users WHERE id = ?").bind(id).first();
}

async function ensureProject(db, userId) {
  const existing = await db.prepare("SELECT * FROM studio_projects WHERE user_id = ? LIMIT 1").bind(userId).first();
  if (existing) return existing;
  const id = crypto.randomUUID();
  await db.prepare("INSERT INTO studio_projects (id, user_id, name) VALUES (?, ?, 'My tokens')").bind(id, userId).run();
  return await db.prepare("SELECT * FROM studio_projects WHERE id = ?").bind(id).first();
}

function mapToken(r) {
  return {
    id: r.id, projectId: r.project_id, network: r.network, code: r.code, issuerName: r.issuer_name,
    description: r.description, imageUrl: r.image_url, homeDomain: r.home_domain, supply: r.supply,
    issuerAddress: r.issuer_address, distributorAddress: r.distributor_address, status: r.status,
    publicPage: !!r.public_page, contractMode: r.contract_mode, contractName: r.contract_name,
    contractRate: r.contract_rate, contractPeriod: r.contract_period, createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

async function logTurn(db, userId, provider, model, tokensIn, tokensOut, outcome) {
  try {
    await ensureStudioSchema(db);
    await db.prepare("INSERT INTO studio_ai_turns (id, user_id, provider, model, tokens_in, tokens_out, outcome) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(crypto.randomUUID(), userId ?? null, provider, model, tokensIn ?? 0, tokensOut ?? 0, outcome).run();
  } catch (err) {
    console.warn("Could not log architect turn", String(err));
  }
}

/**
 * Handle a Contract Studio / Intel API request.
 * @param verify optional JWT verifier (token, secret) => payload, from the legacy worker.
 */
export async function handleStudio(request, env, apiPath, url, verify) {
  const method = request.method;
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";

  // Optional auth, same as optionalAuth in the Node API.
  let user = null;
  const auth = request.headers.get("authorization");
  if (auth?.startsWith("Bearer ") && env.LUMINA_JWT_SECRET && verify) {
    try { user = await verify(auth.slice(7), env.LUMINA_JWT_SECRET); } catch { user = null; }
  }

  const body = await readBody(request);
  const secretGuard = () => containsSecretKey(body) ? json({ error: apiPath.startsWith("/intel/") ? "Secret keys never go into PLU-Lumina." : "Secret keys never go into Contract Studio." }, 400) : null;

  try {
    // ---------- Intel ----------
    if (method === "POST" && apiPath === "/intel/history") {
      const bad = secretGuard(); if (bad) return bad;
      const inspected = inspectAddress(body.address ?? "");
      if (!inspected.ok) return json({ error: inspected.message || "Paste a Pi wallet address that starts with G." }, 400);
      return json(await loadPayments(asNetwork(body.network), inspected.value));
    }
    if (method === "POST" && apiPath === "/intel/receipts") {
      const bad = secretGuard(); if (bad) return bad;
      const inspected = inspectAddress(body.address ?? "");
      if (!inspected.ok) return json({ error: inspected.message || "Paste a Pi wallet address that starts with G." }, 400);
      const loaded = await loadPayments(asNetwork(body.network), inspected.value);
      const price = await loadPrice();
      if (body.format === "pdf") {
        const pdf = buildSimplePdf("PLU-Lumina Pi receipts", [
          "Non-custodial export. PLU-Lumina never holds funds.",
          `Address: ${inspected.value}`,
          `Network: ${asNetwork(body.network)}`,
          `Sandbox data: ${loaded.sandbox ? "yes" : "no"}`,
          ...loaded.payments.map((p) => `${p.createdAt} ${p.direction} ${p.amount} PI  USD ${(Number(p.amount) * price.usd).toFixed(2)}`),
        ]);
        return file(pdf instanceof Uint8Array ? pdf : new Uint8Array(pdf), "application/pdf", "lumina-receipts.pdf");
      }
      const header = "date,direction,amount_pi,usd_estimate,from,to,hash,memo,sandbox";
      const rows = loaded.payments.map((p) =>
        [p.createdAt, p.direction, p.amount, (Number(p.amount) * price.usd).toFixed(2), p.from, p.to, p.hash, p.memo, loaded.sandbox]
          .map((v) => `"${String(v).replace(/"/g, '""')}"`)
          .join(","),
      );
      return file([header, ...rows].join("\n"), "text/csv", "lumina-tax.csv");
    }
    if (method === "POST" && apiPath === "/intel/shield") {
      const bad = secretGuard(); if (bad) return bad;
      return json(checkShield(body));
    }
    if (method === "POST" && apiPath === "/intel/watchtower") {
      const bad = secretGuard(); if (bad) return bad;
      const addresses = parseAddresses(body.addresses);
      if (addresses.length === 0) return json({ error: "Add at least one valid Pi wallet address." }, 400);
      const network = asNetwork(body.network);
      const [lockups, whales] = await Promise.all([loadLockups(network, addresses), loadWhaleAlerts(network, addresses)]);
      return json({ addresses, lockups: lockups.events, alerts: whales.alerts, sandbox: lockups.sandbox || whales.sandbox });
    }
    if (method === "POST" && apiPath === "/intel/portfolio") {
      const bad = secretGuard(); if (bad) return bad;
      const addresses = parseAddresses(body.addresses);
      if (addresses.length === 0) return json({ error: "Add at least one valid Pi wallet address." }, 400);
      const network = asNetwork(body.network);
      const price = await loadPrice();
      const wallets = [];
      let totalPi = 0;
      let sandbox = price.sandbox;
      for (const address of addresses) {
        const account = await loadAccount(network, address);
        sandbox = sandbox || account.sandbox;
        const pi = Number(account.balance);
        totalPi += pi;
        wallets.push({ address, balance: account.balance, usd: Number((pi * price.usd).toFixed(2)), active: account.active, unreachable: account.unreachable });
      }
      return json({
        wallets,
        totalPi: totalPi.toFixed(7),
        totalUsd: Number((totalPi * price.usd).toFixed(2)),
        priceUsd: price.usd,
        series: price.series,
        sandbox,
        notice: "Read-only valuation. PLU-Lumina never holds Pi or any other asset.",
      });
    }

    // ---------- Studio (guest-friendly) ----------
    if (method === "GET" && apiPath === "/studio/templates") return json({ templates: STARTER_TEMPLATES });
    if (method === "POST" && apiPath === "/studio/trust-score") {
      const bad = secretGuard(); if (bad) return bad;
      return json(scoreTokenSafety({ ...EMPTY_TOKEN, ...(body.token ?? {}) }, { ...DEFAULT_CONTRACT, ...(body.contract ?? {}) }));
    }
    if (method === "POST" && apiPath === "/studio/dry-run") {
      const bad = secretGuard(); if (bad) return bad;
      return json(dryRunLaunch({ ...EMPTY_TOKEN, ...(body.token ?? {}) }, { ...DEFAULT_CONTRACT, ...(body.contract ?? {}) }));
    }
    if (method === "POST" && apiPath === "/studio/address/inspect") {
      const bad = secretGuard(); if (bad) return bad;
      return json(inspectAddress(body.address ?? ""));
    }
    if (method === "POST" && apiPath === "/studio/horizon/account") {
      const bad = secretGuard(); if (bad) return bad;
      return json(await checkHorizonAccount(asNetwork(body.network), body.address ?? ""));
    }
    if (method === "POST" && apiPath === "/studio/architect") {
      const bad = secretGuard(); if (bad) return bad;
      if (!rateLimit(`arch:${user?.uid ?? ip}`, 10, 60_000)) {
        return json({ error: "The Architect is paused for a minute. The form still works." }, 429);
      }
      let dbUserId = null;
      if (user?.uid && env.DB) {
        try { dbUserId = (await ensureUser(env.DB, user.uid, user.username)).id; } catch {}
      }
      if (body.mode === "guide" || body.mode === "contract" || !body.mode) {
        const guided = guideFromDescription({
          network: asNetwork(body.network),
          message: body.message ?? "",
          token: body.token ?? body.current ?? {},
          contract: body.contract ?? DEFAULT_CONTRACT,
          history: body.history ?? [],
        });
        if (env.DB) await logTurn(env.DB, dbUserId, "sandbox", "guide", 0, 0, guided.refused ? "refused" : "ok");
        return json({ ...guided, provider: "sandbox", outcome: guided.refused ? "refused" : "ok" });
      }
      const result = await runArchitect({
        network: asNetwork(body.network),
        current: body.current ?? {},
        history: body.history ?? [],
        message: body.message ?? "",
        mode: body.mode,
      });
      if (env.DB) await logTurn(env.DB, dbUserId, result.provider, result.model, result.tokensIn, result.tokensOut, result.outcome);
      return json({ ...result.reply, provider: result.provider, outcome: result.outcome });
    }
    if (method === "POST" && apiPath === "/studio/check") {
      const bad = secretGuard(); if (bad) return bad;
      if (!rateLimit(`toml:${ip}`, 10, 60 * 60_000)) return json({ error: "Guest pi.toml checks are limited to 10 an hour." }, 429);
      return json(await runTomlChecks({
        domain: String(body.domain ?? "").toLowerCase(),
        code: String(body.code ?? ""),
        issuer: inspectAddress(body.issuer ?? "").value,
      }));
    }
    if (method === "POST" && apiPath === "/studio/progress") {
      const bad = secretGuard(); if (bad) return bad;
      return json(await readChainProgress({
        network: asNetwork(body.network),
        code: body.code ?? "",
        issuer: body.issuer ?? "",
        distributor: body.distributor ?? "",
        homeDomain: body.homeDomain ?? "",
      }));
    }
    if (method === "GET" && apiPath === "/studio/fees") {
      return json(await fetchFeeStats(asNetwork(url.searchParams.get("network"))));
    }
    if (method === "POST" && apiPath === "/studio/run-kit") {
      const bad = secretGuard(); if (bad) return bad;
      const network = asNetwork(body.network);
      if (network === "mainnet") return json({ error: "Minting is off on Mainnet." }, 400);
      const token = body.token ?? EMPTY_TOKEN;
      const issues = [...validateTokenDraft(token), ...validateWalletPair(body.issuer ?? "", body.distributor ?? "")];
      if (issues.length) return json({ error: "Add both wallet addresses and valid token settings to download the run kit.", issues }, 400);
      const files = buildRunKit(network, token, { issuer: body.issuer, distributor: body.distributor });
      const zip = zipStore(files);
      return file(zip instanceof Uint8Array ? zip : new Uint8Array(zip), "application/zip", `${token.code || "token"}-run-kit.zip`);
    }
    if (method === "POST" && apiPath === "/studio/contract-kit") {
      const bad = secretGuard(); if (bad) return bad;
      const network = asNetwork(body.network);
      if (network === "mainnet") return json({ error: "Contract deploys are off on Mainnet." }, 400);
      let lockupDays;
      try {
        lockupDays = parseContractKitLockupDays(body.lockupDays ?? body.contract?.lockupDays);
      } catch (err) {
        return json({ error: err instanceof Error ? err.message : "lockupDays must be an integer from 1 to 3650." }, 400);
      }
      const files = buildContractKit(network, {
        mode: body.mode === "subscription" ? "subscription" : "utility",
        name: body.name || "pi_utility_contract",
        rate: body.rate || "10",
        period: body.period || "2592000",
        lockupDays: String(lockupDays),
      });
      return json({ files, experimental: true, explanation: "Experimental Soroban contracts for Testnet. Unaudited. Deploy instructions only; PLU-Lumina never signs or submits a transaction." });
    }

    // ---------- Saved tokens (requires Pi sign-in) ----------
    const needsAuth = apiPath === "/studio/tokens" || apiPath.startsWith("/studio/tokens/") || apiPath === "/studio/alerts";
    if (needsAuth) {
      if (!user?.uid) return json({ error: "Sign in with Pi to save this project.", code: "UNAUTHORIZED" }, 401);
      const db = env.DB;
      await ensureStudioSchema(db);
      const me = await ensureUser(db, user.uid, user.username);
      const project = await ensureProject(db, me.id);
      const owned = async (id) => await db.prepare("SELECT * FROM studio_tokens WHERE id = ? AND project_id = ?").bind(id, project.id).first();

      if (method === "GET" && apiPath === "/studio/tokens") {
        const network = asNetwork(url.searchParams.get("network"));
        const rows = await db.prepare("SELECT * FROM studio_tokens WHERE project_id = ? AND network = ? ORDER BY updated_at DESC").bind(project.id, network).all();
        return json({ tokens: (rows.results ?? []).map(mapToken) });
      }
      if (method === "POST" && apiPath === "/studio/tokens") {
        const bad = secretGuard(); if (bad) return bad;
        const t = body.token ?? {};
        const id = crypto.randomUUID();
        await db.prepare(`INSERT INTO studio_tokens (id, project_id, network, code, issuer_name, description, image_url, home_domain, supply, issuer_address, distributor_address, contract_mode, contract_name, contract_rate, contract_period)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .bind(id, project.id, asNetwork(body.network), t.code ?? "", t.issuerName ?? "", t.description ?? "", t.imageUrl ?? "", t.homeDomain ?? "", t.supply ?? "", body.issuer ?? "", body.distributor ?? "",
            body.contract?.mode ?? "utility", body.contract?.name ?? "pi_utility_contract", String(body.contract?.rate ?? "10"), String(body.contract?.period ?? "2592000")).run();
        await db.prepare("INSERT INTO studio_token_versions (id, token_id, version, snapshot, changes, source) VALUES (?, ?, 1, ?, ?, ?)")
          .bind(crypto.randomUUID(), id, JSON.stringify({ token: t, contract: body.contract ?? null }), JSON.stringify(["Created"]), String(body.source ?? "manual")).run();
        return json({ token: mapToken(await owned(id)) }, 201);
      }
      let m = apiPath.match(/^\/studio\/tokens\/([^/]+)$/);
      if (m && method === "PATCH") {
        const bad = secretGuard(); if (bad) return bad;
        const ex = await owned(m[1]);
        if (!ex) return json({ error: "Token not found" }, 404);
        const t = body.token ?? {};
        const pick = (v, old) => (v === undefined || v === null ? old : v);
        await db.prepare(`UPDATE studio_tokens SET code=?, issuer_name=?, description=?, image_url=?, home_domain=?, supply=?, issuer_address=?, distributor_address=?, status=?, public_page=?, contract_mode=?, contract_name=?, contract_rate=?, contract_period=?, updated_at=datetime('now') WHERE id=?`)
          .bind(pick(t.code, ex.code), pick(t.issuerName, ex.issuer_name), pick(t.description, ex.description), pick(t.imageUrl, ex.image_url), pick(t.homeDomain, ex.home_domain), pick(t.supply, ex.supply),
            pick(body.issuer, ex.issuer_address), pick(body.distributor, ex.distributor_address), pick(body.status, ex.status), body.publicPage === undefined ? ex.public_page : (body.publicPage ? 1 : 0),
            pick(body.contract?.mode, ex.contract_mode), pick(body.contract?.name, ex.contract_name), pick(body.contract?.rate, ex.contract_rate), pick(body.contract?.period, ex.contract_period), ex.id).run();
        const v = await db.prepare("SELECT MAX(version) AS v FROM studio_token_versions WHERE token_id = ?").bind(ex.id).first();
        await db.prepare("INSERT INTO studio_token_versions (id, token_id, version, snapshot, changes, source) VALUES (?, ?, ?, ?, ?, ?)")
          .bind(crypto.randomUUID(), ex.id, (v?.v ?? 0) + 1, JSON.stringify({ token: t, contract: body.contract ?? null }), JSON.stringify(body.changes ?? ["Updated"]), String(body.source ?? "manual")).run();
        return json({ token: mapToken(await owned(ex.id)) });
      }
      m = apiPath.match(/^\/studio\/tokens\/([^/]+)\/history$/);
      if (m && method === "GET") {
        const ex = await owned(m[1]);
        if (!ex) return json({ error: "Token not found" }, 404);
        const rows = await db.prepare("SELECT * FROM studio_token_versions WHERE token_id = ? ORDER BY version DESC").bind(ex.id).all();
        return json({ versions: (rows.results ?? []).map((r) => ({ id: r.id, version: r.version, snapshot: JSON.parse(r.snapshot), changes: JSON.parse(r.changes), source: r.source, createdAt: r.created_at })) });
      }
      m = apiPath.match(/^\/studio\/tokens\/([^/]+)\/restore$/);
      if (m && method === "POST") {
        const ex = await owned(m[1]);
        if (!ex) return json({ error: "Token not found" }, 404);
        const ver = await db.prepare("SELECT * FROM studio_token_versions WHERE token_id = ? AND version = ?").bind(ex.id, Number(body.version)).first();
        if (!ver) return json({ error: "Version not found" }, 404);
        const snap = JSON.parse(ver.snapshot);
        const t = snap.token ?? {};
        await db.prepare(`UPDATE studio_tokens SET code=?, issuer_name=?, description=?, image_url=?, home_domain=?, supply=?, updated_at=datetime('now') WHERE id=?`)
          .bind(t.code ?? ex.code, t.issuerName ?? ex.issuer_name, t.description ?? ex.description, t.imageUrl ?? ex.image_url, t.homeDomain ?? ex.home_domain, t.supply ?? ex.supply, ex.id).run();
        const v = await db.prepare("SELECT MAX(version) AS v FROM studio_token_versions WHERE token_id = ?").bind(ex.id).first();
        await db.prepare("INSERT INTO studio_token_versions (id, token_id, version, snapshot, changes, source) VALUES (?, ?, ?, ?, ?, 'restore')")
          .bind(crypto.randomUUID(), ex.id, (v?.v ?? 0) + 1, ver.snapshot, JSON.stringify([`Restored version ${body.version}`])).run();
        return json({ token: mapToken(await owned(ex.id)) });
      }
      m = apiPath.match(/^\/studio\/tokens\/([^/]+)\/toml-check$/);
      if (m && method === "POST") {
        const bad = secretGuard(); if (bad) return bad;
        const ex = await owned(m[1]);
        if (!ex) return json({ error: "Token not found" }, 404);
        const result = await runTomlChecks({ domain: String(body.domain ?? ex.home_domain ?? "").toLowerCase(), code: ex.code, issuer: ex.issuer_address });
        await db.prepare("INSERT INTO studio_checks (id, token_id, kind, results, all_passed) VALUES (?, ?, 'toml', ?, ?)").bind(crypto.randomUUID(), ex.id, JSON.stringify(result.results), result.allPassed ? 1 : 0).run();
        return json(result);
      }
      if (method === "GET" && apiPath === "/studio/alerts") {
        const tokens = await db.prepare("SELECT * FROM studio_tokens WHERE project_id = ?").bind(project.id).all();
        const alerts = [];
        for (const tk of tokens.results ?? []) {
          const rows = await db.prepare("SELECT * FROM studio_alerts WHERE token_id = ?").bind(tk.id).all();
          for (const a of rows.results ?? []) alerts.push({ id: a.id, tokenId: a.token_id, kind: a.kind, message: a.message, muted: !!a.muted, openedAt: a.opened_at, resolvedAt: a.resolved_at });
        }
        return json({ alerts });
      }
    }

    const pub = apiPath.match(/^\/studio\/public\/([^/]+)\/([^/]+)\/([^/]+)$/);
    if (pub && method === "GET") {
      const db = env.DB;
      await ensureStudioSchema(db);
      const row = await db.prepare("SELECT * FROM studio_tokens WHERE network = ? AND code = ? AND issuer_address = ? AND public_page = 1 LIMIT 1")
        .bind(asNetwork(pub[1]), decodeURIComponent(pub[2]), decodeURIComponent(pub[3])).first();
      if (!row) return json({ error: "Not Found" }, 404);
      return json({ token: mapToken(row) });
    }

    return json({ error: "Not Found" }, 404);
  } catch (err) {
    console.error("studio route error", String(err), err?.stack);
    return json({ error: "Something went wrong. Your data is safe. Please try again." }, 500);
  }
}
