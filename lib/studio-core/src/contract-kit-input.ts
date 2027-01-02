import { DEFAULT_CONTRACT, MAX_LOCKUP_DAYS, type ContractDraft } from "./files";
import { UNENFORCED_CONTRACT_FIELDS } from "./contract-fields";

export const CONTRACT_KIT_FIELDS = [
  "mode",
  "name",
  "rate",
  "period",
  "decimals",
  "mintable",
  "burnable",
  "freezable",
  "vestingDays",
  "lockupDays",
  "feeBps",
] as const;

type Field = (typeof CONTRACT_KIT_FIELDS)[number];

export type ContractKitInput =
  | { ok: true; network: "testnet"; contract: ContractDraft }
  | { ok: false; status: 400 | 422; error: string };

class InputError extends Error {
  constructor(public status: 400 | 422, message: string) {
    super(message);
  }
}

const flags = ["mintable", "burnable", "freezable"] as const;
const numbers = {
  rate: [1, 1_000_000_000],
  period: [1, 3650 * 86400],
  decimals: [0, 7],
  vestingDays: [0, 3650],
  feeBps: [0, 10000],
} as const;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function has(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function integer(value: unknown, min: number, max: number): number | null {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string" && /^[0-9]{1,16}$/.test(value)
        ? Number(value)
        : NaN;
  return Number.isSafeInteger(n) && n >= min && n <= max ? n : null;
}

function fail(message: string, status: 400 | 422 = 400): never {
  throw new InputError(status, message);
}

/** Shared validation for /studio/contract-kit and /api/studio/contract-kit. */
export function parseContractKitInput(body: unknown): ContractKitInput {
  try {
    if (!isObject(body)) fail("Request body must be a JSON object.");
    const input = body as Record<string, unknown>;
    const fields = CONTRACT_KIT_FIELDS as readonly string[];
    const unknown: string[] = [];
    for (const key of Object.keys(input)) {
      if (key !== "network" && key !== "contract" && !fields.includes(key)) unknown.push(key);
    }
    let nested: Record<string, unknown> = {};
    if (has(input, "contract")) {
      if (!isObject(input.contract)) fail("contract must be a JSON object.");
      nested = input.contract as Record<string, unknown>;
      for (const key of Object.keys(nested)) {
        if (!fields.includes(key)) unknown.push("contract." + key);
      }
    }
    if (unknown.length > 0) {
      fail("Unknown field(s): " + unknown.map((key) => key.slice(0, 64)).join(", ") + ".", 422);
    }

    if (has(input, "network")) {
      if (input.network === "mainnet") fail("Contract deploys are off on Mainnet.");
      if (input.network !== "testnet") fail('network must be "testnet".');
    }

    const merged: Record<string, unknown> = {};
    for (const field of CONTRACT_KIT_FIELDS) {
      const top = has(input, field);
      const inner = has(nested, field);
      if (top && inner) fail(field + " was provided both at the top level and in contract.");
      if (top) merged[field] = input[field];
      else if (inner) merged[field] = nested[field];
    }

    const contract: ContractDraft = { ...DEFAULT_CONTRACT };
    if (has(merged, "mode")) {
      if (merged.mode !== "utility" && merged.mode !== "subscription") {
        fail('mode must be "utility" or "subscription".');
      }
      contract.mode = merged.mode as ContractDraft["mode"];
    }
    if (has(merged, "name")) {
      if (typeof merged.name !== "string" || !/^[a-z][a-z0-9_]{0,63}$/.test(merged.name)) {
        fail("name must be 1 to 64 characters, start with a lowercase letter, and contain only lowercase letters, digits, and underscores.");
      }
      contract.name = merged.name as string;
    }
    for (const flag of flags) {
      if (has(merged, flag)) {
        if (typeof merged[flag] !== "boolean") fail(flag + " must be a boolean.");
        contract[flag] = merged[flag] as boolean;
      }
    }
    for (const key of Object.keys(numbers) as (keyof typeof numbers)[]) {
      if (!has(merged, key)) continue;
      const [min, max] = numbers[key];
      const n = integer(merged[key], min, max);
      if (n === null) fail(key + " must be an integer from " + min + " to " + max + ".");
      contract[key] = String(n);
    }

    const lock: Field = "lockupDays";
    if (!has(merged, lock) && contract.mode !== "subscription") {
      fail('lockupDays is required and must be an integer from 1 to 3650, or "none".');
    }
    if (!has(merged, lock) || merged.lockupDays === "none") {
      contract.lockupDays = "none";
    } else {
      const n = integer(merged.lockupDays, 1, MAX_LOCKUP_DAYS);
      if (n === null) fail('lockupDays must be an integer from 1 to 3650, or "none".');
      contract.lockupDays = String(n);
    }

    for (const field of UNENFORCED_CONTRACT_FIELDS[contract.mode]) {
      if (contract[field] !== DEFAULT_CONTRACT[field]) {
        fail(field + " is not enforced by " + contract.mode + " contracts.", 422);
      }
    }
    return { ok: true, network: "testnet", contract };
  } catch (err) {
    if (err instanceof InputError) return { ok: false, status: err.status, error: err.message };
    throw err;
  }
}
