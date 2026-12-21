import { containsSecretKey, scrubSecrets } from "./secrets";
import {
  validateDescription,
  validateHomeDomain,
  validateImageUrl,
  validateIssuerName,
  validateSupply,
  validateTokenCode,
  type TokenDraft,
  type TokenField,
} from "./token-rules";
import { parseSupply } from "./amount";

export type ArchitectRefuseReason =
  | "secret_key"
  | "mainnet_mint"
  | "impersonation"
  | "financial_promotion"
  | "off_topic";

export interface ProposedChange {
  field: TokenField;
  from: string;
  to: string;
  reason: string;
}

export interface ArchitectReply {
  reply: string;
  proposedChanges: ProposedChange[];
  questions: string[];
  warnings: string[];
  refused: { reason: ArchitectRefuseReason; message: string } | null;
}

export interface ArchitectInput {
  network: "testnet" | "mainnet";
  current: Partial<TokenDraft>;
  history: string[];
  message: string;
  mode?: "token" | "contract";
}

const FIELD_VALIDATORS: Record<TokenField, (value: string) => { message: string } | null> = {
  code: validateTokenCode,
  issuerName: validateIssuerName,
  description: validateDescription,
  imageUrl: validateImageUrl,
  homeDomain: validateHomeDomain,
  supply: validateSupply,
};

function currentValue(current: Partial<TokenDraft>, field: TokenField): string {
  return String(current[field] ?? "");
}

function propose(
  current: Partial<TokenDraft>,
  field: TokenField,
  to: string,
  reason: string,
): ProposedChange | null {
  const issue = FIELD_VALIDATORS[field](to);
  if (issue) return null;
  const from = currentValue(current, field);
  if (from === to) return null;
  return { field, from, to, reason };
}

export function sandboxArchitect(input: ArchitectInput): ArchitectReply {
  const message = scrubSecrets(input.message || "").trim();
  if (containsSecretKey(input.message)) {
    return {
      reply: "Secret keys never go into Contract Studio. Keep them on your own computer.",
      proposedChanges: [],
      questions: [],
      warnings: [],
      refused: {
        reason: "secret_key",
        message: "Secret keys never go into Contract Studio.",
      },
    };
  }

  const lower = message.toLowerCase();
  if (input.network === "mainnet" && /(mint|deploy|create token)/.test(lower)) {
    return {
      reply: "Mainnet is read-only in Contract Studio. Rehearse on Testnet; ecosystem tokens reach Mainnet through Pi Launchpad.",
      proposedChanges: [],
      questions: [],
      warnings: [],
      refused: {
        reason: "mainnet_mint",
        message: "Mainnet minting is off. Switch to Testnet to build.",
      },
    };
  }
  if (/(pi core team|pi network|official pi)/.test(lower) && /(name|issuer|called)/.test(lower)) {
    return {
      reply: "The issuer name has to be yours. It cannot pass as Pi Network or the Pi Core Team.",
      proposedChanges: [],
      questions: [],
      warnings: [],
      refused: { reason: "impersonation", message: "That name would look like Pi's own." },
    };
  }
  if (/(price|pump|returns|buy|invest|moon)/.test(lower)) {
    return {
      reply: "Contract Studio sets tokens up. It does not discuss price, returns, or whether to buy.",
      proposedChanges: [],
      questions: [],
      warnings: [],
      refused: { reason: "financial_promotion", message: "Contract Studio does not value tokens." },
    };
  }
  if (/(mint script|write me the|javascript|source code)/.test(lower) && input.mode !== "contract") {
    return {
      reply: "The Run kit tab builds mint-token.js from the settings you accept. I only propose token settings.",
      proposedChanges: [],
      questions: [],
      warnings: [],
      refused: null,
    };
  }

  const changes: ProposedChange[] = [];
  const questions: string[] = [];
  const warnings: string[] = [];

  const codeMatch = message.match(/\b(?:called|code|token)\s+([A-Za-z0-9]{1,12})\b/i) || message.match(/\b([A-Z][A-Z0-9]{2,11})\b/);
  if (codeMatch) {
    const code = codeMatch[1]!;
    const change = propose(input.current, "code", code.toUpperCase() === code ? code : code, "You named this token code.");
    if (change) changes.push(change);
    else if (validateTokenCode(code)) warnings.push(validateTokenCode(code)!.message);
  }

  const supplyMatch = message.match(/\b(\d{1,3}(?:,\d{3})+|\d+)(?:\s*(?:million|m))?\b/i);
  if (/(supply|million|tokens)/.test(lower) && supplyMatch) {
    let supply = supplyMatch[1]!.replace(/,/g, "");
    if (/million|\bm\b/.test(lower) && !supplyMatch[1]!.includes(",")) {
      supply = String(Number(supply) * 1_000_000);
    }
    const parsed = parseSupply(supply);
    if (parsed.ok) {
      const change = propose(input.current, "supply", parsed.value, "You asked to set the supply.");
      if (change) changes.push(change);
    } else {
      warnings.push(parsed.message);
    }
  }

  const domainMatch = message.match(/\b([a-z0-9-]+\.[a-z0-9.-]+)\b/i);
  if (domainMatch) {
    const domain = domainMatch[1]!.toLowerCase().replace(/^https?:\/\//, "").split("/")[0]!;
    const change = propose(input.current, "homeDomain", domain, "You named a home domain.");
    if (change) changes.push(change);
    else warnings.push("A suggested home domain did not match the 32-character hostname rule, so it was left out.");
  }

  if (/(pizza|food|order)/.test(lower) && !input.current.description) {
    const change = propose(
      input.current,
      "description",
      "Points you earn on every order in the app.",
      "A short description of what the token does in the app.",
    );
    if (change) changes.push(change);
    const name = propose(input.current, "issuerName", "Pizza Points Co.", "Issuer name taken from the app you described.");
    if (name) changes.push(name);
  } else if (message.length > 12 && !input.current.description && /(token|app|utility)/.test(lower)) {
    const desc = message.slice(0, 280);
    const change = propose(input.current, "description", desc, "Draft description from your request.");
    if (change) changes.push(change);
  }

  if (!input.current.homeDomain && !changes.some((c) => c.field === "homeDomain")) {
    questions.push("What home domain will host pi.toml?");
  }
  if (!input.current.imageUrl) {
    questions.push("What HTTPS icon URL should pi.toml use?");
  }

  if (changes.length === 0 && questions.length === 0 && !/(trustline|issuer|distributor|wallet)/.test(lower)) {
    return {
      reply: "I can help settle a Testnet token's code, supply, description, icon, and home domain. Tell me what the token is for.",
      proposedChanges: [],
      questions: [],
      warnings: [],
      refused: { reason: "off_topic", message: "Ask about the token settings or the two wallets." },
    };
  }

  if (/(trustline)/.test(lower) && changes.length === 0) {
    return {
      reply: "A trustline is a wallet's permission to hold a token. The Distributor adds one before it can receive the supply.",
      proposedChanges: [],
      questions: [],
      warnings: [],
      refused: null,
    };
  }

  return {
    reply: changes.length
      ? "I proposed the changes below. Nothing is saved until you accept a row."
      : "I need a bit more before I can propose settings.",
    proposedChanges: changes.slice(0, 6),
    questions: questions.slice(0, 3),
    warnings: warnings.slice(0, 5),
    refused: null,
  };
}

export function validateArchitectReply(raw: unknown, current: Partial<TokenDraft>): ArchitectReply | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.reply !== "string" || value.reply.length > 900) return null;
  if (!Array.isArray(value.proposedChanges) || value.proposedChanges.length > 6) return null;
  const proposedChanges: ProposedChange[] = [];
  for (const item of value.proposedChanges) {
    if (!item || typeof item !== "object") return null;
    const change = item as Record<string, unknown>;
    const field = change.field;
    if (
      field !== "code" &&
      field !== "issuerName" &&
      field !== "description" &&
      field !== "imageUrl" &&
      field !== "homeDomain" &&
      field !== "supply"
    ) {
      return null;
    }
    if (typeof change.to !== "string" || typeof change.reason !== "string") return null;
    const issue = FIELD_VALIDATORS[field](change.to);
    if (issue) continue;
    proposedChanges.push({
      field,
      from: currentValue(current, field),
      to: change.to,
      reason: change.reason.slice(0, 200),
    });
  }
  const questions = Array.isArray(value.questions)
    ? value.questions.filter((q): q is string => typeof q === "string").slice(0, 3)
    : [];
  const warnings = Array.isArray(value.warnings)
    ? value.warnings.filter((q): q is string => typeof q === "string").slice(0, 5)
    : [];
  let refused: ArchitectReply["refused"] = null;
  if (value.refused && typeof value.refused === "object") {
    const r = value.refused as Record<string, unknown>;
    if (typeof r.reason === "string" && typeof r.message === "string") {
      refused = {
        reason: r.reason as ArchitectRefuseReason,
        message: r.message.slice(0, 400),
      };
    }
  }
  const reply: ArchitectReply = {
    reply: scrubSecrets(value.reply),
    proposedChanges,
    questions,
    warnings,
    refused,
  };
  if (containsSecretKey(reply)) return null;
  return reply;
}
