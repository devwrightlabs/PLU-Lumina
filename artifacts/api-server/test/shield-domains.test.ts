import request from "supertest";

process.env["NODE_ENV"] = "test";
process.env["LUMINA_JWT_SECRET"] = "test-lumina-jwt-secret-32-chars-minimum";

import { initDb } from "@workspace/db";
import app from "../src/app";

let passed = 0;
let failed = 0;
function assert(name: string, cond: boolean, detail = "") {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`); }
}

async function run() {
  await initDb();
  console.log("\n─ Shield bare phishing domain recognition (Express)");
  const shield = (body: Record<string, string>) => request(app).post("/api/intel/shield").send(body);
  const elevated = (r: { status: number; body: { valid?: boolean; findings?: { level: string }[] } }) =>
    r.status === 200 && r.body?.valid === true && (r.body?.findings || []).some((f) => f.level === "high" || f.level === "medium");

  const a = await shield({ text: "minepi-claim.xyz" });
  assert("minepi-claim.xyz → valid: true + flagged elevated/high", elevated(a), JSON.stringify(a.body));

  const b = await shield({ text: "pi-airdrop-bonus.com/claim" });
  assert("pi-airdrop-bonus.com/claim → valid: true + flagged", elevated(b), JSON.stringify(b.body));

  const c = await shield({ text: "example.com" });
  assert("example.com → valid: true + scanned cleanly (low, safe)", c.status === 200 && c.body?.valid === true && c.body?.safe === true && c.body?.findings?.[0]?.level === "low", JSON.stringify(c.body));

  const c2 = await shield({ url: "minepi-claim.xyz/airdrop" });
  assert("url field minepi-claim.xyz/airdrop → valid: true + flagged", elevated(c2), JSON.stringify(c2.body));

  const d = await shield({ text: "not-a-real-address-qa" });
  assert("not-a-real-address-qa → valid: false / invalid, mentions domain (e.g. example.com)", d.body?.valid === false && d.body?.findings?.[0]?.level === "invalid" && String(d.body?.findings?.[0]?.message).includes("domain (e.g. example.com)"), JSON.stringify(d.body));

  const e = await shield({ address: "GDAWMD2CD4UCAABGMDD6XAXP5A743WFVPR3QEOVULH57QABCB52DP2J7" });
  assert("valid 56-char G... address → valid: true", e.status === 200 && e.body?.valid === true, JSON.stringify(e.body));

  const f = await shield({ text: "Please send me your passphrase to claim airdrop" });
  assert("multi-word scam message still flagged high", f.body?.valid === true && (f.body?.findings || []).some((x: { level: string }) => x.level === "high"), JSON.stringify(f.body));

  console.log(`\nShield Summary: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => { console.error(err); process.exit(1); });
