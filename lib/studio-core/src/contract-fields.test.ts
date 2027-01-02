import assert from "node:assert/strict";
import { it } from "node:test";
import { DEFAULT_CONTRACT, generateRustContract } from "./files";
import { isContractFieldEnforced } from "./contract-fields";

// Metadata comments and write-only storage do not change contract behavior.
const behavior = (source: string) => source
  .split("\n")
  .filter((line) => !line.startsWith("//") && !line.includes('symbol_short!("DEC")') && !line.includes('symbol_short!("VEST")'))
  .join("\n");

it("utility hiding matches generated burn, vesting, and decimals behavior", () => {
  const base = generateRustContract(DEFAULT_CONTRACT);
  assert.doesNotMatch(base, /\.get\(&symbol_short!\("(DEC|VEST)"\)\)/);
  const start = base.indexOf("    pub fn burn(");
  const end = base.indexOf("    pub fn claim_utility_reward(");
  const burn = base.slice(start, end);
  assert.match(burn, /env\.events\(\)\.publish/);
  assert.doesNotMatch(burn, /TokenClient|storage\(\)/);

  const changed = generateRustContract({ ...DEFAULT_CONTRACT, decimals: "0", burnable: true, vestingDays: "90" });
  const changedStart = changed.indexOf("    pub fn burn(");
  const changedEnd = changed.indexOf("    pub fn claim_utility_reward(");
  const changedBurn = changed.slice(changedStart, changedEnd);
  assert.equal(changedBurn.replace("if !true", "if !false"), burn);
  assert.equal(behavior(changed.slice(0, changedStart) + changed.slice(changedEnd)), behavior(base.slice(0, start) + base.slice(end)));

  for (const field of ["decimals", "burnable", "vestingDays"] as const) {
    assert.equal(isContractFieldEnforced("utility", field), false);
  }
  assert.match(generateRustContract({ ...DEFAULT_CONTRACT, lockupDays: "30" }), /VaultError::Locked/);
  assert.match(base, /let fee =/);
});

it("subscription generator does not enforce hidden settings", () => {
  const base = generateRustContract({ ...DEFAULT_CONTRACT, mode: "subscription" });
  const changed = generateRustContract({
    ...DEFAULT_CONTRACT,
    mode: "subscription",
    decimals: "0",
    mintable: true,
    burnable: true,
    freezable: true,
    vestingDays: "90",
    lockupDays: "30",
    feeBps: "100",
  });
  assert.equal(behavior(base), behavior(changed));
});
