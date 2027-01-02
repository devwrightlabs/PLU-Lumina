import type { ContractDraft } from "./files";
import { isContractFieldEnforced } from "./contract-fields";
import type { TokenDraft } from "./token-rules";
import { validateTokenDraft } from "./token-rules";

export interface TrustScore {
  score: number;
  grade: "strong" | "fair" | "weak";
  reasons: string[];
  badge: string;
}

export function scoreTokenSafety(token: TokenDraft, contract: ContractDraft): TrustScore {
  let score = 40;
  const reasons: string[] = [];
  if (!contract.mintable) {
    score += 20;
    reasons.push("Supply is fixed after launch.");
  } else {
    reasons.push("Mint is still on, so supply can grow.");
  }
  if (!contract.freezable) {
    score += 20;
    reasons.push("No freeze trap: holders cannot be frozen by a switch.");
  } else {
    score -= 10;
    reasons.push("A freeze switch is on. That can look like a rug-pull control.");
  }
  if (isContractFieldEnforced(contract.mode, "lockupDays") && Number(contract.lockupDays || "0") > 0) {
    score += 10;
    reasons.push("Claims are time-locked.");
  }
  if (isContractFieldEnforced(contract.mode, "feeBps") && Number(contract.feeBps || "0") <= 100) {
    score += 5;
    reasons.push("Transfer fee is 1% or less.");
  } else if (isContractFieldEnforced(contract.mode, "feeBps")) {
    reasons.push("Transfer fee is above 1%.");
  }
  if (validateTokenDraft(token).length === 0) {
    score += 10;
    reasons.push("Token fields pass the Studio rules.");
  }
  score = Math.max(0, Math.min(100, score));
  const grade = score >= 80 ? "strong" : score >= 60 ? "fair" : "weak";
  const badge = `PLU-Lumina Shield ${score}/100 · ${token.code || "TOKEN"} · ${grade} · not a listing claim`;
  return { score, grade, reasons, badge };
}

export interface DryRunResult {
  ok: boolean;
  steps: { title: string; detail: string }[];
  sandbox: true;
}

export function dryRunLaunch(token: TokenDraft, contract: ContractDraft): DryRunResult {
  const supply = token.supply || "0";
  return {
    ok: Boolean(token.code && supply !== "0"),
    sandbox: true,
    steps: [
      { title: "Simulate distributor trustline", detail: `Sandbox accepted a trustline for ${token.code || "the token"}. No Pi was spent.` },
      { title: "Simulate mint to distributor", detail: `Sandbox credited ${supply} ${token.code || "tokens"} with ${contract.decimals || "7"} decimals.` },
      { title: "Simulate transfer", detail: contract.freezable ? "Transfer paused in the dry run because freeze is on." : "Sandbox transferred 1 token to a demo holder." },
      { title: "Simulate safety checks", detail: scoreTokenSafety(token, contract).badge },
    ],
  };
}
