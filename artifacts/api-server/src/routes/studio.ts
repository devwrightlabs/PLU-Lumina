import { Router, type IRouter, type Response } from "express";
import { db, usersTable, studioProjectsTable, studioTokensTable, studioTokenVersionsTable, studioChecksTable, studioAlertsTable, studioAiTurnsTable } from "@workspace/db";
import { and, desc, eq } from "drizzle-orm";
import {
  buildContractKit,
  parseContractKitLockupDays,
  buildRunKit,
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
  type ContractDraft,
  type StudioNetwork,
  type TokenDraft,
} from "@workspace/studio-core";
import { optionalAuth, requireStudioAuth, type AuthedRequest } from "../lib/optional-auth";
import { checkHorizonAccount, fetchFeeStats, readChainProgress } from "../lib/studio/horizon";
import { runTomlChecks } from "../lib/studio/toml-check";
import { runArchitect } from "../lib/studio/llm";
import { logger } from "../lib/logger";

const router: IRouter = Router();

const guestHits = new Map<string, number[]>();

function rateLimit(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const hits = (guestHits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= max) return false;
  hits.push(now);
  guestHits.set(key, hits);
  return true;
}

function rejectSecrets(body: unknown, res: Response): boolean {
  if (containsSecretKey(body)) {
    res.status(400).json({ error: "Secret keys never go into Contract Studio." });
    return true;
  }
  return false;
}

function asNetwork(value: unknown): StudioNetwork {
  return value === "mainnet" ? "mainnet" : "testnet";
}

function routeId(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

async function ensureUser(uid: string, username: string) {
  const existing = await db.select().from(usersTable).where(eq(usersTable.piUid, uid)).limit(1);
  if (existing[0]) return existing[0];
  const inserted = await db
    .insert(usersTable)
    .values({ piUid: uid, username, isVerified: true })
    .returning();
  return inserted[0]!;
}

async function ensureProject(userId: string) {
  const existing = await db.select().from(studioProjectsTable).where(eq(studioProjectsTable.userId, userId)).limit(1);
  if (existing[0]) return existing[0];
  const inserted = await db.insert(studioProjectsTable).values({ userId, name: "My tokens" }).returning();
  return inserted[0]!;
}

router.use(optionalAuth);

router.get("/studio/templates", (_req, res) => {
  res.json({ templates: STARTER_TEMPLATES });
});

router.post("/studio/trust-score", (req, res) => {
  if (rejectSecrets(req.body, res)) return;
  const body = req.body as { token?: TokenDraft; contract?: ContractDraft };
  res.json(scoreTokenSafety(body.token ?? { code: "", issuerName: "", description: "", imageUrl: "", homeDomain: "", supply: "" }, { ...DEFAULT_CONTRACT, ...body.contract }));
});

router.post("/studio/dry-run", (req, res) => {
  if (rejectSecrets(req.body, res)) return;
  const body = req.body as { token?: TokenDraft; contract?: ContractDraft };
  res.json(dryRunLaunch(body.token ?? { code: "", issuerName: "", description: "", imageUrl: "", homeDomain: "", supply: "" }, { ...DEFAULT_CONTRACT, ...body.contract }));
});

router.post("/studio/address/inspect", (req, res) => {
  if (rejectSecrets(req.body, res)) return;
  res.json(inspectAddress((req.body as { address?: string }).address ?? ""));
});

router.post("/studio/horizon/account", async (req, res) => {
  if (rejectSecrets(req.body, res)) return;
  const { network, address } = req.body as { network?: string; address?: string };
  const result = await checkHorizonAccount(asNetwork(network), address ?? "");
  res.json(result);
});

router.post("/studio/architect", async (req: AuthedRequest, res) => {
  if (rejectSecrets(req.body, res)) return;
  const ip = req.ip ?? "unknown";
  if (!rateLimit(`arch:${req.luminaUser?.uid ?? ip}`, 10, 60_000)) {
    res.status(429).json({ error: "The Architect is paused for a minute. The form still works." });
    return;
  }
  const body = req.body as {
    network?: string;
    current?: Partial<TokenDraft>;
    history?: string[];
    message?: string;
    mode?: "token" | "contract" | "guide";
    token?: Partial<TokenDraft>;
    contract?: Partial<ContractDraft>;
  };
  if (body.mode === "guide" || body.mode === "contract" || !body.mode) {
    const guided = guideFromDescription({
      network: asNetwork(body.network),
      message: body.message ?? "",
      token: body.token ?? body.current ?? {},
      contract: body.contract ?? DEFAULT_CONTRACT,
      history: body.history ?? [],
    });
    try {
      await db.insert(studioAiTurnsTable).values({
        provider: "sandbox",
        model: "guide",
        tokensIn: 0,
        tokensOut: 0,
        outcome: guided.refused ? "refused" : "ok",
      });
    } catch (err) {
      logger.warn({ err }, "Could not log architect turn");
    }
    res.json({ ...guided, provider: "sandbox", outcome: guided.refused ? "refused" : "ok" });
    return;
  }
  const result = await runArchitect({
    network: asNetwork(body.network),
    current: body.current ?? {},
    history: body.history ?? [],
    message: body.message ?? "",
    mode: body.mode,
  });
  try {
    await db.insert(studioAiTurnsTable).values({
      provider: result.provider,
      model: result.model,
      tokensIn: result.tokensIn,
      tokensOut: result.tokensOut,
      outcome: result.outcome,
    });
  } catch (err) {
    logger.warn({ err }, "Could not log architect turn");
  }
  res.json({ ...result.reply, provider: result.provider, outcome: result.outcome });
});

router.post("/studio/check", async (req, res) => {
  if (rejectSecrets(req.body, res)) return;
  const ip = req.ip ?? "unknown";
  if (!rateLimit(`toml:${ip}`, 10, 60 * 60_000)) {
    res.status(429).json({ error: "Guest pi.toml checks are limited to 10 an hour." });
    return;
  }
  const { domain, code, issuer } = req.body as { domain?: string; code?: string; issuer?: string };
  const result = await runTomlChecks({
    domain: String(domain ?? "").toLowerCase(),
    code: String(code ?? ""),
    issuer: inspectAddress(issuer ?? "").value,
  });
  res.json(result);
});

router.post("/studio/progress", async (req, res) => {
  if (rejectSecrets(req.body, res)) return;
  const body = req.body as {
    network?: string;
    code?: string;
    issuer?: string;
    distributor?: string;
    homeDomain?: string;
  };
  const result = await readChainProgress({
    network: asNetwork(body.network),
    code: body.code ?? "",
    issuer: body.issuer ?? "",
    distributor: body.distributor ?? "",
    homeDomain: body.homeDomain ?? "",
  });
  res.json(result);
});

router.get("/studio/fees", async (req, res) => {
  const network = asNetwork(req.query.network);
  res.json(await fetchFeeStats(network));
});

router.post("/studio/run-kit", (req, res) => {
  if (rejectSecrets(req.body, res)) return;
  const body = req.body as {
    network?: string;
    token?: TokenDraft;
    issuer?: string;
    distributor?: string;
  };
  const network = asNetwork(body.network);
  if (network === "mainnet") {
    res.status(400).json({ error: "Minting is off on Mainnet." });
    return;
  }
  const token = body.token ?? {
    code: "",
    issuerName: "",
    description: "",
    imageUrl: "",
    homeDomain: "",
    supply: "",
  };
  const issues = [...validateTokenDraft(token), ...validateWalletPair(body.issuer ?? "", body.distributor ?? "")];
  if (issues.length) {
    res.status(400).json({ error: "Add both wallet addresses and valid token settings to download the run kit.", issues });
    return;
  }
  const files = buildRunKit(network, token, { issuer: body.issuer!, distributor: body.distributor! });
  const zip = zipStore(files);
  res.setHeader("content-type", "application/zip");
  res.setHeader("content-disposition", `attachment; filename="${token.code || "token"}-run-kit.zip"`);
  res.send(Buffer.from(zip));
});

router.post("/studio/contract-kit", (req, res) => {
  if (rejectSecrets(req.body, res)) return;
  const body = req.body as {
    network?: string;
    mode?: "utility" | "subscription";
    name?: string;
    rate?: string;
    period?: string;
    lockupDays?: string | number;
    contract?: { lockupDays?: string | number };
  };
  const network = asNetwork(body.network);
  if (network === "mainnet") {
    res.status(400).json({ error: "Contract deploys are off on Mainnet." });
    return;
  }
  let lockupDays: number;
  try {
    lockupDays = parseContractKitLockupDays(body.lockupDays ?? body.contract?.lockupDays);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "lockupDays must be an integer from 1 to 3650." });
    return;
  }
  const files = buildContractKit(network, {
    mode: body.mode === "subscription" ? "subscription" : "utility",
    name: body.name || "pi_utility_contract",
    rate: body.rate || "10",
    period: body.period || "2592000",
    lockupDays: String(lockupDays),
  });
  res.json({
    files,
    experimental: true,
    explanation:
      "Experimental Soroban contracts for Testnet. Unaudited. Deploy instructions only; PLU-Lumina never signs or submits a transaction.",
  });
});

router.get("/studio/tokens", requireStudioAuth, async (req: AuthedRequest, res) => {
  const user = await ensureUser(req.luminaUser!.uid, req.luminaUser!.username);
  const project = await ensureProject(user.id);
  const network = asNetwork(req.query.network);
  const tokens = await db
    .select()
    .from(studioTokensTable)
    .where(and(eq(studioTokensTable.projectId, project.id), eq(studioTokensTable.network, network)))
    .orderBy(desc(studioTokensTable.updatedAt));
  res.json({ project, tokens });
});

router.post("/studio/tokens", requireStudioAuth, async (req: AuthedRequest, res) => {
  if (rejectSecrets(req.body, res)) return;
  const user = await ensureUser(req.luminaUser!.uid, req.luminaUser!.username);
  const project = await ensureProject(user.id);
  const body = req.body as Partial<TokenDraft> & { network?: string };
  const network = asNetwork(body.network);
  if (network === "mainnet") {
    res.status(400).json({ error: "Create tokens on Testnet. Mainnet is read-only." });
    return;
  }
  const inserted = await db
    .insert(studioTokensTable)
    .values({
      projectId: project.id,
      network,
      code: body.code ?? "",
      issuerName: body.issuerName ?? "",
      description: body.description ?? "",
      imageUrl: body.imageUrl ?? "",
      homeDomain: (body.homeDomain ?? "").toLowerCase(),
      supply: body.supply ?? "",
    })
    .returning();
  const token = inserted[0]!;
  await db.insert(studioTokenVersionsTable).values({
    tokenId: token.id,
    version: 1,
    snapshot: token,
    changes: [{ field: "created", to: token.code }],
    source: "user",
  });
  res.status(201).json({ token });
});

router.patch("/studio/tokens/:id", requireStudioAuth, async (req: AuthedRequest, res) => {
  if (rejectSecrets(req.body, res)) return;
  const user = await ensureUser(req.luminaUser!.uid, req.luminaUser!.username);
  const project = await ensureProject(user.id);
  const existing = await db
    .select()
    .from(studioTokensTable)
    .where(and(eq(studioTokensTable.id, routeId(req.params.id)), eq(studioTokensTable.projectId, project.id)))
    .limit(1);
  if (!existing[0]) {
    res.status(404).json({ error: "Token not found" });
    return;
  }
  const body = req.body as Record<string, string>;
  const next = {
    code: body.code ?? existing[0].code,
    issuerName: body.issuerName ?? existing[0].issuerName,
    description: body.description ?? existing[0].description,
    imageUrl: body.imageUrl ?? existing[0].imageUrl,
    homeDomain: (body.homeDomain ?? existing[0].homeDomain).toLowerCase(),
    supply: body.supply ?? existing[0].supply,
    issuerAddress: body.issuerAddress ?? existing[0].issuerAddress,
    distributorAddress: body.distributorAddress ?? existing[0].distributorAddress,
    contractMode: body.contractMode ?? existing[0].contractMode,
    contractName: body.contractName ?? existing[0].contractName,
    contractRate: body.contractRate ?? existing[0].contractRate,
    contractPeriod: body.contractPeriod ?? existing[0].contractPeriod,
    publicPage: body.publicPage === "true" ? true : existing[0].publicPage,
    updatedAt: new Date(),
  };
  const updated = await db.update(studioTokensTable).set(next).where(eq(studioTokensTable.id, existing[0].id)).returning();
  const versions = await db
    .select()
    .from(studioTokenVersionsTable)
    .where(eq(studioTokenVersionsTable.tokenId, existing[0].id));
  await db.insert(studioTokenVersionsTable).values({
    tokenId: existing[0].id,
    version: versions.length + 1,
    snapshot: updated[0],
    changes: Object.keys(body).map((field) => ({ field, to: body[field] })),
    source: body.source === "architect" ? "architect" : "user",
  });
  res.json({ token: updated[0] });
});

router.get("/studio/tokens/:id/history", requireStudioAuth, async (req: AuthedRequest, res) => {
  const user = await ensureUser(req.luminaUser!.uid, req.luminaUser!.username);
  const project = await ensureProject(user.id);
  const existing = await db
    .select()
    .from(studioTokensTable)
    .where(and(eq(studioTokensTable.id, routeId(req.params.id)), eq(studioTokensTable.projectId, project.id)))
    .limit(1);
  if (!existing[0]) {
    res.status(404).json({ error: "Token not found" });
    return;
  }
  const versions = await db
    .select()
    .from(studioTokenVersionsTable)
    .where(eq(studioTokenVersionsTable.tokenId, existing[0].id))
    .orderBy(desc(studioTokenVersionsTable.version));
  res.json({ versions });
});

router.post("/studio/tokens/:id/restore", requireStudioAuth, async (req: AuthedRequest, res) => {
  const user = await ensureUser(req.luminaUser!.uid, req.luminaUser!.username);
  const project = await ensureProject(user.id);
  const existing = await db
    .select()
    .from(studioTokensTable)
    .where(and(eq(studioTokensTable.id, routeId(req.params.id)), eq(studioTokensTable.projectId, project.id)))
    .limit(1);
  if (!existing[0]) {
    res.status(404).json({ error: "Token not found" });
    return;
  }
  const version = Number((req.body as { version?: number }).version);
  const rows = await db
    .select()
    .from(studioTokenVersionsTable)
    .where(and(eq(studioTokenVersionsTable.tokenId, existing[0].id), eq(studioTokenVersionsTable.version, version)))
    .limit(1);
  if (!rows[0]) {
    res.status(404).json({ error: "Version not found" });
    return;
  }
  const snapshot = rows[0].snapshot as Record<string, string>;
  const updated = await db
    .update(studioTokensTable)
    .set({
      code: snapshot.code ?? existing[0].code,
      issuerName: snapshot.issuerName ?? existing[0].issuerName,
      description: snapshot.description ?? existing[0].description,
      imageUrl: snapshot.imageUrl ?? existing[0].imageUrl,
      homeDomain: snapshot.homeDomain ?? existing[0].homeDomain,
      supply: snapshot.supply ?? existing[0].supply,
      updatedAt: new Date(),
    })
    .where(eq(studioTokensTable.id, existing[0].id))
    .returning();
  res.json({ token: updated[0] });
});

router.get("/studio/alerts", requireStudioAuth, async (req: AuthedRequest, res) => {
  const user = await ensureUser(req.luminaUser!.uid, req.luminaUser!.username);
  const project = await ensureProject(user.id);
  const tokens = await db.select().from(studioTokensTable).where(eq(studioTokensTable.projectId, project.id));
  const alerts = [];
  for (const token of tokens) {
    const rows = await db.select().from(studioAlertsTable).where(eq(studioAlertsTable.tokenId, token.id));
    alerts.push(...rows.filter((a) => !a.resolvedAt && !a.muted));
  }
  res.json({ alerts });
});

router.post("/studio/tokens/:id/toml-check", requireStudioAuth, async (req: AuthedRequest, res) => {
  const user = await ensureUser(req.luminaUser!.uid, req.luminaUser!.username);
  const project = await ensureProject(user.id);
  const existing = await db
    .select()
    .from(studioTokensTable)
    .where(and(eq(studioTokensTable.id, routeId(req.params.id)), eq(studioTokensTable.projectId, project.id)))
    .limit(1);
  if (!existing[0]) {
    res.status(404).json({ error: "Token not found" });
    return;
  }
  const result = await runTomlChecks({
    domain: existing[0].homeDomain,
    code: existing[0].code,
    issuer: existing[0].issuerAddress,
  });
  await db.insert(studioChecksTable).values({
    tokenId: existing[0].id,
    kind: "toml",
    results: result.results,
    allPassed: result.allPassed,
  });
  if (!result.allPassed) {
    await db.insert(studioAlertsTable).values({
      tokenId: existing[0].id,
      kind: "toml",
      message: result.results.find((r) => !r.pass && !r.advice)?.fix || "A pi.toml check failed.",
    });
  }
  res.json(result);
});

router.get("/studio/public/:network/:code/:issuer", async (req, res) => {
  const issuer = inspectAddress(req.params.issuer);
  if (!issuer.ok) {
    res.status(400).json({ error: issuer.message });
    return;
  }
  const rows = await db
    .select()
    .from(studioTokensTable)
    .where(
      and(
        eq(studioTokensTable.network, asNetwork(req.params.network)),
        eq(studioTokensTable.code, req.params.code),
        eq(studioTokensTable.issuerAddress, issuer.value),
        eq(studioTokensTable.publicPage, true),
      ),
    )
    .limit(1);
  if (!rows[0]) {
    res.status(404).json({ error: "This token page is not published." });
    return;
  }
  res.json({
    token: {
      code: rows[0].code,
      issuerName: rows[0].issuerName,
      description: rows[0].description,
      imageUrl: rows[0].imageUrl,
      issuerAddress: rows[0].issuerAddress,
      homeDomain: rows[0].homeDomain,
      network: rows[0].network,
    },
    notice: "Not endorsed by Pi Network. Contract Studio checks this token's setup, not who runs it.",
  });
});

export default router;
