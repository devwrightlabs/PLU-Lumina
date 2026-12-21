import { parseSupply, isValidHomeDomain } from "./amount";
import { inspectAddress } from "./address";

export const BLOCKED_CODES = new Set(["PI", "TESTPI", "PINETWORK", "PICORE"]);
export const BLOCKED_ISSUER_NAMES = ["pi network", "pi core team", "pi community company"];

export type TokenField =
  | "code"
  | "issuerName"
  | "description"
  | "imageUrl"
  | "homeDomain"
  | "supply";

export interface TokenDraft {
  code: string;
  issuerName: string;
  description: string;
  imageUrl: string;
  homeDomain: string;
  supply: string;
}

export interface FieldIssue {
  field: TokenField | "issuer" | "distributor";
  message: string;
  warning?: boolean;
}

export function validateTokenCode(code: string): FieldIssue | null {
  if (!/^[A-Za-z0-9]{1,12}$/.test(code)) {
    return { field: "code", message: "Use 1 to 12 letters or digits." };
  }
  if (BLOCKED_CODES.has(code.toUpperCase())) {
    return { field: "code", message: "That code looks like Pi's own. Choose one that's clearly yours." };
  }
  return null;
}

export function tokenCodeWarning(code: string): FieldIssue | null {
  if (code.toUpperCase().startsWith("PI") && !BLOCKED_CODES.has(code.toUpperCase())) {
    return { field: "code", message: "Codes starting with PI can look official to Pi users.", warning: true };
  }
  return null;
}

export function validateIssuerName(name: string): FieldIssue | null {
  if (name.length < 1 || name.length > 60) {
    return { field: "issuerName", message: "This is the name of whoever issues the token: you or your project." };
  }
  const lower = name.toLowerCase();
  if (BLOCKED_ISSUER_NAMES.some((blocked) => lower.includes(blocked))) {
    return { field: "issuerName", message: "This is the name of whoever issues the token: you or your project." };
  }
  return null;
}

export function validateDescription(description: string): FieldIssue | null {
  if (description.length < 1 || description.length > 280) {
    return { field: "description", message: "Say what the token does in your app, in a sentence or two." };
  }
  return null;
}

export function validateImageUrl(url: string): FieldIssue | null {
  if (!url.startsWith("https://") || url.length > 300) {
    return { field: "imageUrl", message: "The icon needs an https:// link." };
  }
  return null;
}

export function validateHomeDomain(domain: string): FieldIssue | null {
  if (!isValidHomeDomain(domain) || /https?:\/\//i.test(domain) || domain.includes("/")) {
    return { field: "homeDomain", message: "Use just the domain, like mytoken.app, 32 characters or fewer." };
  }
  return null;
}

export function validateSupply(supply: string): FieldIssue | null {
  const parsed = parseSupply(supply);
  if (!parsed.ok) return { field: "supply", message: parsed.message };
  return null;
}

export function validateTokenDraft(draft: TokenDraft): FieldIssue[] {
  return [
    validateTokenCode(draft.code),
    validateIssuerName(draft.issuerName),
    validateDescription(draft.description),
    validateImageUrl(draft.imageUrl),
    validateHomeDomain(draft.homeDomain),
    validateSupply(draft.supply),
  ].filter((issue): issue is FieldIssue => issue !== null);
}

export function validateWalletPair(issuer: string, distributor: string): FieldIssue[] {
  const issues: FieldIssue[] = [];
  const issuerCheck = inspectAddress(issuer);
  const distCheck = inspectAddress(distributor);
  if (!issuerCheck.ok) issues.push({ field: "issuer", message: issuerCheck.message || "Paste the Issuer address from your Pi Wallet." });
  if (!distCheck.ok) issues.push({ field: "distributor", message: distCheck.message || "Paste the Distributor address from your Pi Wallet." });
  if (issuerCheck.ok && distCheck.ok && issuerCheck.value === distCheck.value) {
    issues.push({ field: "distributor", message: "Issuer and Distributor must be two different wallets." });
  }
  return issues;
}

export const EMPTY_TOKEN: TokenDraft = {
  code: "",
  issuerName: "",
  description: "",
  imageUrl: "",
  homeDomain: "",
  supply: "",
};
