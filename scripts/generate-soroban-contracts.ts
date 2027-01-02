import { mkdirSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { buildContractKit, DEFAULT_CONTRACT } from "../lib/studio-core/src/files";
import { parseContractKitInput } from "../lib/studio-core/src/contract-kit-input";

const out = process.argv[2] || "/tmp/soroban-generated";
const cases = [
  { name: "no-lockup", lockupDays: "none", freezable: false, mintable: false },
  { name: "lock-30", lockupDays: "30", freezable: false, mintable: false },
  { name: "freezable-true", lockupDays: "30", freezable: true, mintable: true },
  { name: "freezable-false", lockupDays: "30", freezable: false, mintable: true },
] as const;

for (const { name, ...settings } of cases) {
  const input = parseContractKitInput({ ...DEFAULT_CONTRACT, ...settings });
  assert.equal(input.ok, true);
  if (!input.ok) throw new Error("Invalid contract input");
  const files = buildContractKit(input.network, input.contract);
  const source = files["src/lib.rs"];
  if (settings.freezable) {
    assert.match(source, /pub fn set_frozen/);
    assert.match(files["src/test.rs"], /fn freeze_blocks_claims_until_unfrozen/);
  } else {
    for (const file of ["src/lib.rs", "src/test.rs"]) {
      assert.doesNotMatch(files[file as "src/lib.rs" | "src/test.rs"], /set_frozen|Frozen|"FRZ"|"FREEZE"/);
    }
  }
  for (const [file, content] of Object.entries(files)) {
    const dest = out + "/" + name + "/" + file;
    mkdirSync(dest.slice(0, dest.lastIndexOf("/")), { recursive: true });
    writeFileSync(dest, content);
  }
  console.log("generated", name);
}
