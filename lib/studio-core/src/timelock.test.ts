import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildContractKit, buildRunKit, DEFAULT_CONTRACT, parseContractKitLockupDays, parseGeneratedLockupDays } from "./files";

describe("time-lock generator", () => {
  it("records unlock time at initialization and blocks claims until then", () => {
    const files = buildContractKit("testnet", { ...DEFAULT_CONTRACT, lockupDays: "30" });
    const src = files["src/lib.rs"];
    assert.match(src, /lockup_days=30/);
    assert.match(src, /let lock_secs = \(30u64\)\.checked_mul\(86400\)\.ok_or\(VaultError::Overflow\)\?;/);
    assert.match(src, /let unlock_at = env\.ledger\(\)\.timestamp\(\)\.checked_add\(lock_secs\)\.ok_or\(VaultError::Overflow\)\?;/);
    assert.match(src, /symbol_short!\("UNLOCK"\)/);
    assert.match(src, /if env\.ledger\(\)\.timestamp\(\) < unlock_at/);
    assert.match(src, /AlreadyInitialized/);
    assert.doesNotMatch(src, /lock_days\.saturating_mul\(86400\)/);
    const tests = files["src/test.rs"];
    assert.match(tests, /fn claim_before_unlock_fails/);
    assert.match(tests, /fn claim_after_unlock_succeeds/);
    assert.match(tests, /fn reinitialize_fails/);
  });

  it("generates no lock code for the explicit no-lockup mode", () => {
    assert.equal(DEFAULT_CONTRACT.lockupDays, "none");
    const files = buildContractKit("testnet", { ...DEFAULT_CONTRACT, lockupDays: "none" });
    const output = [files["src/lib.rs"], files["src/test.rs"], files["DEPLOY.md"], files["Cargo.toml"]].join("\n");
    assert.doesNotMatch(output, /LOCK/);
    assert.doesNotMatch(output, /unlock/i);
    assert.doesNotMatch(output, /lock_days/i);
    assert.match(files["src/test.rs"], /fn claim_immediately_succeeds/);
    assert.match(files["src/test.rs"], /fn initialize_vault/);
  });

  it("rejects 0, missing, non-integer, negative and over-3650 lockupDays", () => {
    for (const bad of [undefined, null, "", 0, "0", 3651, "3651", 1.5, "1.5", "30days", -1, "-1", "nope"]) {
      assert.throws(() => parseGeneratedLockupDays(bad));
      assert.throws(() => buildContractKit("testnet", { ...DEFAULT_CONTRACT, lockupDays: bad as string }));
    }
    assert.equal(parseGeneratedLockupDays("none"), null);
    assert.equal(parseGeneratedLockupDays(1), 1);
    assert.equal(parseGeneratedLockupDays("3650"), 3650);
  });

  it("rejects lockupDays outside 1 to 3650 for contract-kit", () => {
    assert.equal(parseContractKitLockupDays(30), 30);
    assert.equal(parseContractKitLockupDays("3650"), 3650);
    for (const bad of [undefined, null, "", 0, "0", "none", 3651, 1.5, "30days", -1]) {
      assert.throws(() => parseContractKitLockupDays(bad));
    }
  });

  it("documents the transfer step, unaudited contract, and Testnet first in the run kit", () => {
    const files = buildRunKit("testnet", {
      code: "TIMELOCK",
      issuerName: "Community Time-Lock",
      description: "Community token with a 30-day time lock.",
      imageUrl: "https://example.com/time-lock-icon.png",
      homeDomain: "time-lock.example.com",
      supply: "1000000",
    }, { issuer: "", distributor: "" });
    const readme = files["RUN.md"];
    assert.match(readme, /transfer them from your own wallet to the contract address/);
    assert.match(readme, /UNAUDITED/);
    assert.match(readme, /Test on Testnet first/);
    assert.match(readme, /not locked/);
    assert.match(files["mint-token.js"], /api\.testnet\.minepi\.com/);
    const deploy = buildContractKit("testnet", { ...DEFAULT_CONTRACT, lockupDays: "30" })["DEPLOY.md"];
    assert.match(deploy, /UNAUDITED/);
    assert.match(deploy, /Test on Pi Testnet first/);
    assert.match(deploy, /transfer them from your own wallet to the contract address/);
  });
});
