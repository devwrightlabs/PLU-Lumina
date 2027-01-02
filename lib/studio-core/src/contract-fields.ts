import { DEFAULT_CONTRACT, type ContractDraft } from "./files";

export type OptionalContractField =
  | "decimals"
  | "mintable"
  | "burnable"
  | "freezable"
  | "vestingDays"
  | "lockupDays"
  | "feeBps";

/**
 * Utility stores decimals and vesting without reading either value, and burn only emits an event.
 * Subscription contracts use only mode, name, rate, and period.
 */
export const UNENFORCED_CONTRACT_FIELDS: Record<ContractDraft["mode"], readonly OptionalContractField[]> = {
  utility: ["decimals", "burnable", "vestingDays"],
  subscription: ["decimals", "mintable", "burnable", "freezable", "vestingDays", "lockupDays", "feeBps"],
};

export function isContractFieldEnforced(mode: ContractDraft["mode"], field: OptionalContractField): boolean {
  return !UNENFORCED_CONTRACT_FIELDS[mode === "subscription" ? "subscription" : "utility"].includes(field);
}

/** Used by the natural-language Architect, which reports any requested setting it could not apply. */
export function removeUnenforcedContractFields(contract: ContractDraft): { contract: ContractDraft; warnings: string[] } {
  const next = { ...contract };
  const warnings: string[] = [];
  for (const field of UNENFORCED_CONTRACT_FIELDS[contract.mode === "subscription" ? "subscription" : "utility"]) {
    const value = next[field];
    if (value !== undefined && String(value) !== String(DEFAULT_CONTRACT[field])) {
      warnings.push(field + " is not supported by " + contract.mode + " contracts and was not applied.");
    }
    Object.assign(next, { [field]: DEFAULT_CONTRACT[field] });
  }
  return { contract: next, warnings };
}
