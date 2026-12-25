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


  console.log("\n─ Shield URLs embedded in the main text box (Express)");
  type ShieldRes = { status: number; body: { valid?: boolean; safe?: boolean; findings?: { level: string; message: string }[] } };
  const threeHigh = (r: ShieldRes) => {
    const f = r.body?.findings || [];
    const msgs = f.map((x) => x.message);
    return r.body?.valid === true && r.body?.safe === false &&
      f.filter((x) => x.level === "high").length >= 3 &&
      msgs.some((m) => /imitates an official Pi Network domain/.test(m)) &&
      msgs.some((m) => /\.xyz domain ending/.test(m)) &&
      msgs.some((m) => /phishing keyword "claim"/.test(m)) &&
      !msgs.some((m) => /No common scam patterns/.test(m));
  };
  const noDupes = (r: ShieldRes) => { const m = (r.body?.findings || []).map((x) => x.message); return new Set(m).size === m.length; };

  const t1 = await shield({ text: "https://minepi-claim.xyz" });
  assert("text https://minepi-claim.xyz → safe:false + 3 high (impersonation, .xyz, claim)", threeHigh(t1), JSON.stringify(t1.body));
  const t2 = await shield({ text: "http://minepi-claim.xyz" });
  assert("text http://minepi-claim.xyz → safe:false + 3 high", threeHigh(t2), JSON.stringify(t2.body));
  const t3 = await shield({ text: "Claim now at https://minepi-claim.xyz" });
  assert("text 'Claim now at https://minepi-claim.xyz' → safe:false + 3 high", threeHigh(t3), JSON.stringify(t3.body));
  const t3b = await shield({ text: "Claim now at minepi-claim.xyz." });
  assert("text 'Claim now at minepi-claim.xyz.' (bare domain, trailing dot) → 3 high", threeHigh(t3b), JSON.stringify(t3b.body));
  const t4 = await shield({ text: "Claim now at https://minepi-claim.xyz", url: "https://minepi-claim.xyz" });
  assert("text + url same link → deduplicated findings (3 unique)", threeHigh(t4) && noDupes(t4) && (t4.body?.findings || []).length === 3, JSON.stringify(t4.body));
  const t5 = await shield({ text: "minepi-claim.xyz" });
  assert("text minepi-claim.xyz → high", threeHigh(t5), JSON.stringify(t5.body));
  const t6 = await shield({ text: "example.com" });
  assert("text example.com → valid:true, low/clean", t6.body?.valid === true && t6.body?.safe === true && t6.body?.findings?.[0]?.level === "low", JSON.stringify(t6.body));
  const t7 = await shield({ text: "https://example.com" });
  assert("text https://example.com → valid:true, low/clean", t7.body?.valid === true && t7.body?.safe === true && t7.body?.findings?.[0]?.level === "low", JSON.stringify(t7.body));
  const t8 = await shield({ text: "not-a-real-address-qa" });
  assert("text not-a-real-address-qa → valid:false / invalid", t8.body?.valid === false && t8.body?.findings?.[0]?.level === "invalid", JSON.stringify(t8.body));


  for (const sample of ["", "   ", "not a real thing!!"]) {
    const r = await shield({ text: sample });
    assert(`garbage/empty ${JSON.stringify(sample)} → valid:false / invalid`, r.body?.valid === false && r.body?.findings?.[0]?.level === "invalid" && String(r.body?.findings?.[0]?.message).includes("paste a valid"), JSON.stringify(r.body));
  }
  const scamUrl = await shield({ text: "Claim free Pi at https://minepi-claim.xyz" });
  assert("multi-word scam URL still valid + high", scamUrl.body?.valid === true && (scamUrl.body?.findings || []).some((f: { level: string }) => f.level === "high"), JSON.stringify(scamUrl.body));
  const scamMsg = await shield({ text: "Send your 24-word passphrase to claim 1000 Pi airdrop" });
  assert("multi-word passphrase scam still valid + high", scamMsg.body?.valid === true && (scamMsg.body?.findings || []).some((f: { level: string }) => f.level === "high"), JSON.stringify(scamMsg.body));

  console.log(`\nShield Summary: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => { console.error(err); process.exit(1); });
