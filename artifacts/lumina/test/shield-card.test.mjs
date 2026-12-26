import test from "node:test";
import assert from "node:assert/strict";
import {
  formatShieldSafetyCard,
  trimShieldTarget,
  summarizeShieldRisk,
  rememberRecentScan,
  readRecentScans,
  clearRecentScans,
  RECENT_SCANS_KEY,
} from "../src/lib/shieldCard.ts";

test("formats a safety card with risk, score, trimmed target, and shield url", () => {
  const text = formatShieldSafetyCard({
    target: "https://minepi-claim.xyz/bonus",
    findings: [{ level: "high", message: "Matched a known scam pattern" }],
  });
  assert.match(text, /^PLU-Lumina Shield Check • Risk: HIGH • Score: \d+\/100 • Target: /);
  assert.match(text, /Findings: Matched a known scam pattern/);
  assert.match(text, /https:\/\/plu-lumina-app\.pages\.dev\/shield$/);
  assert.equal(text.includes("$"), false);
});

test("truncates a long target and keeps both ends", () => {
  const long = "G" + "A".repeat(50) + "ZZZZ";
  const trimmed = trimShieldTarget(long, 24);
  assert.equal(trimmed.length <= 24, true);
  assert.equal(trimmed.includes("…"), true);
  assert.equal(trimmed.startsWith("G"), true);
  assert.equal(trimmed.endsWith("ZZZZ"), true);
});

test("low findings score as LOW", () => {
  const summary = summarizeShieldRisk([{ level: "low", message: "Checked example.com" }]);
  assert.equal(summary.risk, "LOW");
  assert.equal(summary.score, 92);
});

test("recent scans keep the latest five and can be cleared", () => {
  const mem = new Map();
  const storage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };
  for (let i = 0; i < 6; i++) {
    rememberRecentScan(storage, {
      target: "target-" + i,
      risk: "LOW",
      score: 92,
      finding: "ok",
      at: "t" + i,
    });
  }
  const rows = readRecentScans(storage);
  assert.equal(rows.length, 5);
  assert.equal(rows[0].target, "target-5");
  assert.equal(rows.some((r) => r.target === "target-0"), false);
  clearRecentScans(storage);
  assert.equal(storage.getItem(RECENT_SCANS_KEY), null);
});
