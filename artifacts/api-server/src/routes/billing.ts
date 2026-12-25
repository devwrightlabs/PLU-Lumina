import { Router, type IRouter, type Response } from "express";
import crypto from "node:crypto";
import { desc, eq, or } from "drizzle-orm";
import { db, billingEntitlementsTable, billingPaymentsTable } from "@workspace/db";
import { optionalAuth, type AuthedRequest } from "../lib/optional-auth";
import { logger } from "../lib/logger";
import {
  buildQuotedPlans,
  createPegPayRateLock,
  fetchPegPayQuote,
  formatPi2,
  quoteUsdInPi,
  type LuminaPlanSpec,
} from "../lib/pegpay";

const router: IRouter = Router();

// Server-defined USD-pegged tiers, live-quoted in Pi via PegPay.
export const LUMINA_PLANS: LuminaPlanSpec[] = [
  {
    id: "free",
    name: "Core Companion",
    usdCents: 0,
    priceUsd: 0,
    cadence: "free",
    tagline: "Essential read-only Pi intelligence & Testnet Contract Studio.",
    features: [
      "Lumina Shield link, message & address checks",
      "Contract Studio Testnet token & Soroban drafts",
      "Lockup Watchtower & public receipt CSV export",
      "100% non-custodial — never asks for your passphrase",
    ],
    refundPolicy: "Free forever — no charge.",
  },
  {
    id: "pro_monthly",
    name: "Lumina Pro",
    usdCents: 5000,
    priceUsd: 50,
    cadence: "monthly",
    tagline: "Unlimited deep Shield scans, priority Studio exports, and Watchtower alerts.",
    features: [
      "Unlimited batch Shield scans & risk breakdowns",
      "Priority Contract Studio ZIP & PDF audit packs",
      "Multi-wallet Watchtower threshold alerts",
      "Priority private ticket triage via Support Hub",
    ],
    refundPolicy: "7-day full refund on your first plan charge. Non-custodial software license only.",
  },
  {
    id: "studio_pack",
    name: "Contract Studio Pack",
    usdCents: 10000,
    priceUsd: 100,
    cadence: "one_time",
    tagline: "One-time add-on with extended Soroban/Pi pre-launch checklists & templates.",
    features: [
      "Pre-launch stellar.toml & issuer lock checklists",
      "Extended Soroban & utility contract templates",
      "Branded PDF verification sheets for your team",
      "Zero custody — you run every file on your own device",
    ],
    refundPolicy: "7-day refund before pack export download. Non-custodial software add-on.",
  },
];

const PAID_PLAN_MAP = new Map<string, LuminaPlanSpec>(
  LUMINA_PLANS.filter((p) => p.id !== "free").map((p) => [p.id, p]),
);

function getBillingRailState(): { piApiKey: string; simulatedAllowed: boolean; liveReady: boolean } {
  const piApiKey = (process.env["PI_API_KEY"] ?? "").trim();
  // Opt-in dev flag ONLY — strictly disabled by default and never set in production.
  const simulatedAllowed = process.env["ALLOW_SIMULATED_BILLING"] === "true";
  return {
    piApiKey,
    simulatedAllowed,
    liveReady: piApiKey.length > 0,
  };
}

function requirePiSession(req: AuthedRequest, res: Response): boolean {
  if (!req.luminaUser) {
    res.status(401).json({
      error: "Sign in with Pi to manage your Lumina Pro plan.",
      code: "UNAUTHORIZED",
    });
    return false;
  }
  return true;
}

// Public catalog & rail readiness (live-quoted in Pi via PegPay, graceful fallback if unreachable).
router.get(["/billing/plans", "/v1/billing/plans"], async (_req, res: Response) => {
  const rail = getBillingRailState();
  const quote = await fetchPegPayQuote();
  const plans = buildQuotedPlans(LUMINA_PLANS, quote);
  res.json({
    plans,
    rateSource: quote.rateSource,
    quotedAt: quote.quotedAt,
    expiresAt: quote.expiresAt,
    quoteId: quote.quoteId,
    quoteProvider: "pegpay",
    railReady: rail.liveReady || rail.simulatedAllowed,
    railStatus: rail.liveReady || rail.simulatedAllowed ? "configured" : "unavailable",
    liveRailConfigured: rail.liveReady,
    nonCustodial: true,
    supportEmail: "devwrightlabs@gmail.com",
  });
});

// Authenticated entitlement lookup.
router.get(["/billing/entitlement", "/v1/billing/entitlement"], optionalAuth, async (req: AuthedRequest, res: Response) => {
  if (!requirePiSession(req, res)) return;
  const uid = req.luminaUser!.uid;

  const [entitlement] = await db
    .select()
    .from(billingEntitlementsTable)
    .where(eq(billingEntitlementsTable.piUid, uid))
    .limit(1);

  const payments = await db
    .select({
      id: billingPaymentsTable.id,
      paymentId: billingPaymentsTable.paymentId,
      txid: billingPaymentsTable.txid,
      planId: billingPaymentsTable.planId,
      amountPi: billingPaymentsTable.amountPi,
      status: billingPaymentsTable.status,
      rail: billingPaymentsTable.rail,
      createdAt: billingPaymentsTable.createdAt,
    })
    .from(billingPaymentsTable)
    .where(eq(billingPaymentsTable.piUid, uid))
    .orderBy(desc(billingPaymentsTable.createdAt));

  res.json({
    entitlement: entitlement
      ? {
          planId: entitlement.planId,
          status: entitlement.status,
          expiresAt: entitlement.expiresAt,
          updatedAt: entitlement.updatedAt,
        }
      : { planId: "free", status: "active", expiresAt: null, updatedAt: null },
    payments,
  });
});

// Fail-closed checkout intent creation with server-side PegPay rate lock.
router.post(["/billing/checkout", "/v1/billing/checkout"], optionalAuth, async (req: AuthedRequest, res: Response) => {
  if (!requirePiSession(req, res)) return;

  const rail = getBillingRailState();
  if (!rail.liveReady && !rail.simulatedAllowed) {
    res.status(503).json({
      error: "Live Pi payment rail is not configured yet. Core PLU-Lumina tools remain free to use.",
      code: "BILLING_RAIL_UNAVAILABLE",
    });
    return;
  }

  const payload = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  const planId = typeof payload.planId === "string" ? payload.planId.trim() : "";
  const plan = PAID_PLAN_MAP.get(planId);
  if (!plan) {
    res.status(400).json({ error: "Unknown paid planId", code: "INVALID_PLAN" });
    return;
  }

  // Always compute & lock the Pi amount server-side — never trust client-supplied amounts.
  const lock = await createPegPayRateLock(plan.priceUsd);

  res.json({
    planId: plan.id,
    planName: plan.name,
    amountPi: lock.pricePi,
    piAmount: lock.piAmount,
    rateSource: lock.rateSource,
    quoteId: lock.quoteId,
    expiresAt: lock.expiresAt,
    memo: `PLU-Lumina ${plan.name} (${req.luminaUser!.username})`,
    rail: rail.liveReady ? "pi_live" : "simulated_dev",
    nonCustodialNotice: "Software subscription/add-on payment only. PLU-Lumina never holds user funds.",
  });
});

interface PiPaymentApiRecord {
  identifier?: string;
  user_uid?: string;
  amount?: number;
  status?: {
    transaction_verified?: boolean;
    cancelled?: boolean;
    user_cancelled?: boolean;
  };
  transaction?: {
    txid?: string;
    verified?: boolean;
  } | null;
}

async function handleVerifyPayment(req: AuthedRequest, res: Response): Promise<void> {
  if (!requirePiSession(req, res)) return;

  const rail = getBillingRailState();
  if (!rail.liveReady && !rail.simulatedAllowed) {
    res.status(503).json({
      error: "Live Pi payment rail is not configured yet.",
      code: "BILLING_RAIL_UNAVAILABLE",
    });
    return;
  }

  const payload = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  const paymentId = typeof payload.paymentId === "string" ? payload.paymentId.trim() : "";
  const txid = typeof payload.txid === "string" ? payload.txid.trim() : "";
  const planId = typeof payload.planId === "string" ? payload.planId.trim() : "";

  if (!paymentId || paymentId.length > 128) {
    res.status(400).json({ error: "paymentId is required", code: "VALIDATION_ERROR" });
    return;
  }
  if (!txid || txid.length > 128) {
    res.status(400).json({ error: "txid is required", code: "VALIDATION_ERROR" });
    return;
  }

  const plan = PAID_PLAN_MAP.get(planId);
  if (!plan) {
    res.status(400).json({ error: "Unknown paid planId", code: "INVALID_PLAN" });
    return;
  }

  // Strict replay protection: reject duplicate paymentId OR duplicate txid before any external call.
  const existing = await db
    .select({ id: billingPaymentsTable.id })
    .from(billingPaymentsTable)
    .where(or(eq(billingPaymentsTable.paymentId, paymentId), eq(billingPaymentsTable.txid, txid)))
    .limit(1);

  if (existing.length > 0) {
    res.status(409).json({
      error: "This payment or transaction has already been processed.",
      code: "PAYMENT_ALREADY_PROCESSED",
    });
    return;
  }

  const quote = await fetchPegPayQuote();
  const quoted = quoteUsdInPi(plan.priceUsd, quote.piUsdRate, 0);
  let recordedAmountPi = quoted.pricePi;
  let railUsed: "pi_live" | "simulated_dev" = "simulated_dev";

  if (rail.liveReady) {
    railUsed = "pi_live";
    try {
      const piRes = await fetch(`https://api.minepi.com/v2/payments/${encodeURIComponent(paymentId)}`, {
        headers: { Authorization: `Key ${rail.piApiKey}`, Accept: "application/json" },
        signal: AbortSignal.timeout(8000),
      });
      if (!piRes.ok) {
        res.status(404).json({ error: "Payment not found on Pi Network", code: "PAYMENT_NOT_FOUND" });
        return;
      }
      const record = (await piRes.json()) as PiPaymentApiRecord;
      if (record.user_uid && record.user_uid !== req.luminaUser!.uid) {
        res.status(403).json({ error: "Payment does not belong to the authenticated Pi account", code: "FORBIDDEN" });
        return;
      }
      if (record.status?.cancelled || record.status?.user_cancelled) {
        res.status(422).json({ error: "Payment was cancelled on Pi Network", code: "PAYMENT_CANCELLED" });
        return;
      }
      if (!record.status?.transaction_verified || !record.transaction?.txid) {
        res.status(422).json({ error: "Transaction is not verified on Pi Network", code: "TX_NOT_VERIFIED" });
        return;
      }
      if (record.transaction.txid !== txid) {
        res.status(422).json({ error: "txid does not match Pi Network record", code: "TXID_MISMATCH" });
        return;
      }
      const expectedAmount = quoted.piAmount;
      const tolerance = Math.max(0.01, expectedAmount * 0.05);
      if (typeof record.amount !== "number" || Math.abs(record.amount - expectedAmount) > tolerance) {
        res.status(422).json({ error: "Payment amount does not match selected plan", code: "AMOUNT_MISMATCH" });
        return;
      }
      recordedAmountPi = formatPi2(record.amount);
    } catch (err) {
      logger.warn({ err, paymentId }, "Pi billing verification call failed");
      res.status(502).json({ error: "Could not verify payment with Pi Network", code: "UPSTREAM_ERROR" });
      return;
    }
  }

  const now = new Date();
  const expiresAt =
    plan.cadence === "monthly" ? new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000) : null;
  const recordId = `bill_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;

  try {
    await db.insert(billingPaymentsTable).values({
      id: recordId,
      paymentId,
      txid,
      piUid: req.luminaUser!.uid,
      username: req.luminaUser!.username,
      planId: plan.id,
      amountPi: recordedAmountPi,
      status: "completed",
      rail: railUsed,
      createdAt: now,
    });
  } catch (err) {
    const msg = String(err);
    if (/unique|duplicate/i.test(msg)) {
      res.status(409).json({
        error: "This payment or transaction has already been processed.",
        code: "PAYMENT_ALREADY_PROCESSED",
      });
      return;
    }
    throw err;
  }

  await db
    .insert(billingEntitlementsTable)
    .values({
      piUid: req.luminaUser!.uid,
      username: req.luminaUser!.username,
      planId: plan.id,
      status: "active",
      lastPaymentId: paymentId,
      expiresAt,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: billingEntitlementsTable.piUid,
      set: {
        username: req.luminaUser!.username,
        planId: plan.id,
        status: "active",
        lastPaymentId: paymentId,
        expiresAt,
        updatedAt: now,
      },
    });

  res.json({
    ok: true,
    entitlement: {
      planId: plan.id,
      status: "active",
      expiresAt,
      rail: railUsed,
    },
    paymentId,
    txid,
  });
}

router.post(["/billing/verify", "/v1/billing/verify"], optionalAuth, (req: AuthedRequest, res: Response) => {
  void handleVerifyPayment(req, res);
});

router.post(["/billing/pi/complete", "/v1/billing/pi/complete"], optionalAuth, (req: AuthedRequest, res: Response) => {
  void handleVerifyPayment(req, res);
});

export default router;
