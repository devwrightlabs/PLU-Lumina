import { parseSupply } from "./amount";
import { sandboxArchitect, type ArchitectReply, type ProposedChange } from "./architect";
import { sandboxContractArchitect, type ContractArchitectReply } from "./contract-architect";
import { DEFAULT_CONTRACT, type ContractDraft } from "./files";
import { isContractFieldEnforced, removeUnenforcedContractFields } from "./contract-fields";
import type { StudioNetwork } from "./networks";
import {
  validateTokenCode,
  type TokenDraft,
  type TokenField,
} from "./token-rules";

export interface GuidedStudioReply {
  reply: string;
  token: TokenDraft;
  contract: ContractDraft;
  proposedChanges: ProposedChange[];
  questions: string[];
  warnings: string[];
  files: Record<string, string> | null;
  explanation: string;
  auditNotes: string[];
  refused: { reason: string; message: string } | null;
  applied: boolean;
}

function emptyToken(): TokenDraft {
  return { code: "", issuerName: "", description: "", imageUrl: "", homeDomain: "", supply: "" };
}

function takeCode(message: string): string | null {
  const named = message.match(/\b(?:called|named|code)\s+([A-Za-z][A-Za-z0-9]{1,11})\b/i);
  if (named && !validateTokenCode(named[1]!)) return named[1]!;
  const caps = message.match(/\b([A-Z][A-Z0-9]{2,11})\b/);
  if (caps && !validateTokenCode(caps[1]!)) return caps[1]!;
  return null;
}

function takeSupply(message: string): string | null {
  const million = message.match(/\b(\d+(?:\.\d+)?)\s*million\b/i);
  if (million) {
    const parsed = parseSupply(String(Number(million[1]) * 1_000_000));
    return parsed.ok ? parsed.value : null;
  }
  const raw = message.match(/\b(?:supply|of)\s+(\d{1,3}(?:,\d{3})+|\d+(?:\.\d{1,7})?)\b/i);
  if (raw) {
    const parsed = parseSupply(raw[1]!.replace(/,/g, ""));
    return parsed.ok ? parsed.value : null;
  }
  return null;
}

export function guideFromDescription(input: {
  network: StudioNetwork;
  message: string;
  token: Partial<TokenDraft>;
  contract: Partial<ContractDraft>;
  history: string[];
}): GuidedStudioReply {
  const token: TokenDraft = { ...emptyToken(), ...input.token };
  const contract: ContractDraft = { ...DEFAULT_CONTRACT, ...input.contract };
  const architect: ArchitectReply = sandboxArchitect({
    network: input.network,
    current: token,
    history: input.history,
    message: input.message,
    mode: "token",
  });

  if (architect.refused?.reason === "secret_key" || architect.refused?.reason === "mainnet_mint") {
    return {
      reply: architect.reply,
      token,
      contract,
      proposedChanges: [],
      questions: [],
      warnings: architect.warnings,
      files: null,
      explanation: "",
      auditNotes: [],
      refused: architect.refused,
      applied: false,
    };
  }

  const nextToken = { ...token };
  const changes: ProposedChange[] = [...architect.proposedChanges];
  const apply = (field: TokenField, to: string, reason: string) => {
    if (!to || nextToken[field] === to) return;
    changes.push({ field, from: nextToken[field], to, reason });
    nextToken[field] = to;
  };

  const code = takeCode(input.message);
  if (code) apply("code", code, "Taken from the name you used.");
  const supply = takeSupply(input.message);
  if (supply) apply("supply", supply, "Taken from the supply you described.");
  if (!nextToken.description && input.message.trim().length > 8) {
    apply("description", input.message.trim().slice(0, 280), "Drafted from your description.");
  }
  if (!nextToken.issuerName && nextToken.code) {
    apply("issuerName", `${nextToken.code} project`, "Placeholder issuer name from the token code. Edit it to your project name.");
  }

  const lower = input.message.toLowerCase();
  const decimalsMatch = input.message.match(/\b(\d)\s*decimals?\b/i);
  const nextContract: ContractDraft = {
    ...contract,
    decimals: decimalsMatch ? decimalsMatch[1]! : contract.decimals || "7",
    mintable: /\bmint(able|ing)?\b/.test(lower) ? true : contract.mintable,
    burnable: /\bburn(able|ing)?\b/.test(lower) ? true : contract.burnable,
    freezable: /\bfreez(e|able|ing)\b/.test(lower) ? true : contract.freezable,
    vestingDays:
      (input.message.match(/\bvest(?:ing)?(?:\s+for)?\s+(\d+)\s*days?\b/i) ||
        input.message.match(/\b(\d+)\s*day(?:s)?\s+vest/i) ||
        [])[1] || contract.vestingDays,
    lockupDays:
      (input.message.match(/\block(?:up|-up)?(?:\s+for)?\s+(\d+)\s*days?\b/i) ||
        input.message.match(/\b(\d+)\s*day(?:s)?\s+lock/i) ||
        [])[1] || contract.lockupDays,
    feeBps: (() => {
      const pct = input.message.match(/\b(\d+(?:\.\d+)?)\s*%\s*fee\b/i);
      if (pct) return String(Math.round(Number(pct[1]) * 100));
      const bps = input.message.match(/\b(\d+)\s*bps\b/i);
      return bps ? bps[1]! : contract.feeBps;
    })(),
    mode: /subscription|pirc2|monthly/.test(lower) ? "subscription" : contract.mode,
  };

  const wantsContract = /(contract|mint|burn|freeze|vest|lock|fee|subscription|pirc2|audit)/.test(lower) || Boolean(code || supply);
  const contractReply: ContractArchitectReply | null = wantsContract
    ? sandboxContractArchitect({
        network: input.network,
        message: input.message,
        contract: nextContract,
        history: input.history,
      })
    : null;

  const questions = [...architect.questions];
  if (!nextToken.homeDomain) questions.push("What home domain will host pi.toml?");
  if (!nextToken.imageUrl) questions.push("What HTTPS icon URL should the token use?");

  const normalized = removeUnenforcedContractFields(contractReply?.contract ?? nextContract);
  const shown = normalized.contract;
  const featureBits = [
    shown.mode === "subscription" ? "subscription" : null,
    isContractFieldEnforced(shown.mode, "mintable") ? (shown.mintable ? "mint on" : "mint off") : null,
    isContractFieldEnforced(shown.mode, "freezable") ? (shown.freezable ? "freeze on" : "freeze off") : null,
    isContractFieldEnforced(shown.mode, "lockupDays") && Number(shown.lockupDays) > 0 ? "lockup " + shown.lockupDays + " days" : null,
    isContractFieldEnforced(shown.mode, "feeBps") && Number(shown.feeBps) > 0 ? "fee " + shown.feeBps + " bps" : null,
  ].filter(Boolean);

  return {
    reply: `I read your description and updated the live token form and contract configuration. ${featureBits.join(", ")}. Review the generated code below.`,
    token: nextToken,
    contract: shown,
    proposedChanges: changes.slice(0, 8),
    questions: questions.slice(0, 3),
    warnings: [...new Set([
      ...removeUnenforcedContractFields(nextContract).warnings,
      ...(contractReply?.warnings ?? []),
      ...architect.warnings,
    ])].slice(0, 6),
    files: contractReply?.files ?? null,
    explanation: contractReply?.explanation ?? "",
    auditNotes: contractReply?.auditNotes ?? [],
    refused: architect.refused,
    applied: true,
  };
}
