import { Router } from "express";
import type { Request, Response } from "express";
import { logger } from "../lib/logger";
import { invokeSorobanDeposit } from "../lib/sorobanClient";
import { NETWORK_CONFIG } from "../lib/networkConfig";
import { verifyJwt } from "../lib/jwt";
import { requireAuth } from "../lib/auth";

const router = Router();

const PI_STROOPS_PER_PI = 1_000_000;

interface CompletedPayment {
  ownerUid: string;
  txid: string;
  contractAddress: string;
  sorobanTxHash: string | null;
  sorobanError: string | null;
}

const completedPayments = new Map<string, CompletedPayment>();

interface PiPaymentResponse {
  identifier: string;
  user_uid: string;
  amount: number;
  memo: string;
  status: {
    developer_approved: boolean;
    transaction_verified: boolean;
    developer_completed: boolean;
    cancelled: boolean;
    user_cancelled: boolean;
  };
  transaction: {
    txid: string;
    verified: boolean;
    _link: string;
  } | null;
}

async function fetchPiPayment(paymentId: string): Promise<PiPaymentResponse | null> {
  try {
    const res = await fetch(`https://api.minepi.com/v2/payments/${paymentId}`, {
      headers: { Authorization: `Key ${process.env["PI_API_KEY"] ?? ""}` },
    });
    if (!res.ok) return null;
    return (await res.json()) as PiPaymentResponse;
  } catch {
    return null;
  }
}

function checkOwner(req: Request, res: Response, ownerUid: string | undefined): boolean {
  let caller: string | undefined;
  try {
    caller = verifyJwt((req.headers["authorization"] ?? "").slice(7)).uid;
  } catch {
    caller = undefined;
  }
  if (typeof caller !== "string" || !caller) {
    res.status(401).json({ error: "Invalid or expired token", code: "UNAUTHORIZED" });
    return false;
  }
  if (!ownerUid || ownerUid !== caller) {
    res.status(403).json({ error: "Forbidden: cannot access another user's payments", code: "FORBIDDEN" });
    return false;
  }
  return true;
}

router.post("/v1/payments/:id/approve", requireAuth, async (req: Request, res: Response) => {
  const paymentId = req.params["id"] as string;

  const payment = await fetchPiPayment(paymentId);
  if (!payment) {
    logger.warn({ paymentId }, "Pi payment not found or API error on approve");
    res.status(404).json({ error: "Payment not found on Pi Network" });
    return;
  }
  if (!checkOwner(req, res, payment.user_uid)) return;

  logger.info({ paymentId, amount: payment.amount }, "Payment approved");
  res.json({ paymentId, status: "pending_approval", approved: true });
});

router.post("/v1/payments/:id/complete", requireAuth, async (req: Request, res: Response) => {
  const paymentId = req.params["id"] as string;
  const { txid: clientTxid } = req.body as { txid?: string };

  if (!clientTxid || typeof clientTxid !== "string") {
    res.status(400).json({ error: "txid is required" });
    return;
  }

  const cached = completedPayments.get(paymentId);
  if (cached && !checkOwner(req, res, cached.ownerUid)) return;
  if (cached?.sorobanTxHash) {
    logger.info({ paymentId }, "Duplicate /complete — returning cached Soroban result");
    res.status(cached.sorobanError ? 502 : 200).json({
      paymentId,
      txid: cached.txid,
      contractAddress: cached.contractAddress,
      sorobanTxHash: cached.sorobanTxHash,
      sorobanError: cached.sorobanError,
      ...(cached.sorobanError ? { error: "Soroban deposit failed", code: "UPSTREAM_ERROR" } : {}),
      status: cached.sorobanError ? "failed" : "confirmed",
    });
    return;
  }

  if (cached?.sorobanError) {
    logger.info({ paymentId, sorobanError: cached.sorobanError },
      "Duplicate /complete — prior Soroban call failed, retrying");
  }

  const payment = await fetchPiPayment(paymentId);
  if (!payment) {
    logger.warn({ paymentId }, "Pi payment not found during /complete");
    res.status(404).json({ error: "Payment not found on Pi Network" });
    return;
  }
  if (!checkOwner(req, res, payment.user_uid)) return;

  if (!payment.status.transaction_verified) {
    logger.warn({ paymentId }, "Transaction not yet verified by Pi Network");
    res.status(422).json({ error: "Transaction not yet verified on Pi Network" });
    return;
  }

  if (!payment.transaction || !payment.transaction.txid) {
    logger.warn({ paymentId }, "Payment has no on-chain transaction record");
    res.status(422).json({ error: "No on-chain transaction found for this payment" });
    return;
  }

  const verifiedTxid = payment.transaction.txid;

  if (verifiedTxid !== clientTxid) {
    logger.warn({ paymentId, verifiedTxid, clientTxid }, "txid mismatch — rejecting");
    res.status(422).json({ error: "txid does not match Pi Network record" });
    return;
  }

  const amountStroops = String(Math.round(payment.amount * PI_STROOPS_PER_PI));
  const contractAddress = NETWORK_CONFIG.vaultContract;

  logger.info({ paymentId, verifiedTxid, amountStroops, contractAddress },
    "Payment verified — invoking Soroban vault");

  const { sorobanTxHash, error: sorobanError } = await invokeSorobanDeposit({
    amountStroops,
    piTxId: verifiedTxid,
  });

  completedPayments.set(paymentId, {
    ownerUid: payment.user_uid,
    txid: verifiedTxid,
    contractAddress,
    sorobanTxHash,
    sorobanError,
  });

  if (sorobanError) {
    logger.warn({ paymentId, verifiedTxid, sorobanError },
      "Soroban deposit failed (Pi payment still confirmed; client may retry)");
  } else {
    logger.info({ paymentId, verifiedTxid, sorobanTxHash, contractAddress },
      "Soroban deposit recorded on-chain");
  }

  if (sorobanError || !sorobanTxHash) {
    res.status(502).json({
      error: "Soroban deposit failed",
      code: "UPSTREAM_ERROR",
      sorobanError,
      status: "failed",
    });
    return;
  }

  res.json({
    paymentId,
    txid: verifiedTxid,
    contractAddress,
    sorobanTxHash,
    sorobanError,
    status: "confirmed",
  });
});

export default router;
