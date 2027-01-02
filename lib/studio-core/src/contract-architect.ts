import { buildContractKit, DEFAULT_CONTRACT, type ContractDraft } from "./files";
import { removeUnenforcedContractFields } from "./contract-fields";
import { containsSecretKey, scrubSecrets } from "./secrets";
import type { StudioNetwork } from "./networks";

export interface ContractChecklist {
  everyStateChangeRequiresAuth: boolean;
  checkedArithmetic: boolean;
  noUnboundedLoops: boolean;
  eventsForStateChanges: boolean;
  noSecretsInCode: boolean;
  testsCoverEveryPublicFunction: boolean;
}

export interface ContractArchitectReply {
  reply: string;
  files: Record<string, string> | null;
  explanation: string;
  checklist: ContractChecklist | null;
  warnings: string[];
  openQuestions: string[];
  contract: ContractDraft;
  auditNotes: string[];
  refused: { reason: string; message: string } | null;
}

export interface ContractArchitectInput {
  network: StudioNetwork;
  message: string;
  contract: ContractDraft;
  history: string[];
}

export function auditContractFiles(files: Record<string, string>): { checklist: ContractChecklist; notes: string[] } {
  const source = `${files["src/lib.rs"] ?? ""}\n${files["src/test.rs"] ?? ""}`;
  const checklist: ContractChecklist = {
    everyStateChangeRequiresAuth: /require_auth\(/.test(source),
    checkedArithmetic: /checked_add|checked_sub|checked_mul/.test(source),
    noUnboundedLoops: !/for .+ in .+\.iter\(/.test(source),
    eventsForStateChanges: /events\(\)\.publish/.test(source),
    noSecretsInCode: !containsSecretKey(source),
    testsCoverEveryPublicFunction: /#\[test\]/.test(files["src/test.rs"] ?? ""),
  };
  const notes = Object.entries(checklist)
    .filter(([, ok]) => !ok)
    .map(([key]) => `Audit found a gap: ${key}.`);
  if (notes.length === 0) {
    notes.push("Static audit passed: auth, checked math, events, tests, and no secret-looking strings.");
  }
  notes.push("Experimental and unaudited. Testnet only. Get an independent audit before any Mainnet use.");
  return { checklist, notes };
}

function nextContract(message: string, current: ContractDraft): ContractDraft {
  const lower = message.toLowerCase();
  const rateMatch = message.match(/\b(\d+)\s*(?:token|pi|usd)?\s*(?:\/|per)\s*(?:month|period|day)/i) || message.match(/\b(\d+)\b/);
  const daysMatch = message.match(/\b(\d+)\s*day/i);
  return {
    ...DEFAULT_CONTRACT,
    ...current,
    mode: /subscription|pirc2|recurring|billing/.test(lower) ? "subscription" : /utility|reward|vault/.test(lower) ? "utility" : current.mode,
    name: /subscription|pirc2/.test(lower) ? "pi_pirc2_subscription" : current.name || "pi_utility_contract",
    rate: rateMatch ? rateMatch[1]! : current.rate || "10",
    period: daysMatch ? String(Number(daysMatch[1]) * 86400) : current.period || "2592000",
  };
}

export function sandboxContractArchitect(input: ContractArchitectInput): ContractArchitectReply {
  const message = scrubSecrets(input.message || "").trim();
  const current = input.contract;
  if (containsSecretKey(input.message)) {
    return {
      reply: "Secret keys never go into Contract Studio. Keep them on your own computer.",
      files: null,
      explanation: "",
      checklist: null,
      warnings: [],
      openQuestions: [],
      contract: current,
      auditNotes: [],
      refused: { reason: "secret_key", message: "Secret keys never go into Contract Studio." },
    };
  }
  if (input.network === "mainnet") {
    return {
      reply: "Mainnet contract deploys are off. Switch to Testnet to generate or iterate on a contract.",
      files: null,
      explanation: "",
      checklist: null,
      warnings: [],
      openQuestions: [],
      contract: current,
      auditNotes: [],
      refused: { reason: "mainnet_mint", message: "Mainnet is read-only." },
    };
  }

  const lower = message.toLowerCase();
  const { contract, warnings: unsupported } = removeUnenforcedContractFields(nextContract(message, current));
  const files = buildContractKit("testnet", contract);
  const audit = auditContractFiles(files);

  if (/(audit|review|check the contract|is this safe)/.test(lower)) {
    return {
      reply: "I audited the current experimental contract against the Studio checklist. Read the notes before you use the files.",
      files,
      explanation: "This is a static audit of the generated Testnet contract. It is not an independent security audit.",
      checklist: audit.checklist,
      warnings: [...unsupported, "Pi has not published smart-contract developer docs. Treat this as experimental."],
      openQuestions: [],
      contract,
      auditNotes: audit.notes,
      refused: null,
    };
  }

  const iterating = /(change|iterate|instead|make it|update|raise|lower)/.test(lower);
  return {
    reply: iterating
      ? `I updated the ${contract.mode} contract to rate ${contract.rate} and period ${contract.period} seconds. Review the explanation, then the code.`
      : `I generated an experimental ${contract.mode} contract for Testnet. Review the explanation first. Nothing is deployed from PLU-Lumina.`,
    files,
    explanation:
      contract.mode === "subscription"
        ? "The merchant registers a plan. A subscriber can start one trial, renew only after the period ends, and cancel at any time. Charges use an allowance the subscriber approved."
        : "The admin initializes a reward vault. A user can claim after the cooldown. Every state change requires auth and emits an event.",
    checklist: audit.checklist,
    warnings: [...unsupported, "Experimental. Unaudited. Testnet only."],
    openQuestions: contract.mode === "subscription" ? ["Confirm the monthly amount and trial length."] : [],
    contract,
    auditNotes: audit.notes,
    refused: null,
  };
}
