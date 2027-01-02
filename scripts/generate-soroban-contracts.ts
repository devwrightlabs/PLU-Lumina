import { mkdirSync, writeFileSync } from "node:fs";
import { buildContractKit, DEFAULT_CONTRACT } from "../lib/studio-core/src/files";

const out = process.argv[2] || "/tmp/soroban-generated";
for (const [name, lockupDays] of [["no-lockup", "none"], ["lock-30", "30"]] as const) {
  const files = buildContractKit("testnet", { ...DEFAULT_CONTRACT, lockupDays });
  for (const [file, content] of Object.entries(files)) {
    const dest = out + "/" + name + "/" + file;
    mkdirSync(dest.slice(0, dest.lastIndexOf("/")), { recursive: true });
    writeFileSync(dest, content);
  }
  console.log("generated", name);
}
