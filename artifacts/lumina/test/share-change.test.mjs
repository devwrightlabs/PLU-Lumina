import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { shareOrDownloadSnapshot, dataUrlToBlob, snapshotFile, SNAPSHOT_FILENAME } from "../src/lib/snapshotShare.ts";
import {
  LAST_CHECK_KEY,
  readLastCheck,
  writeLastCheck,
  describePortfolioChange,
  parsePi,
  priceTrendPercent,
} from "../src/lib/portfolioChange.ts";

const PNG = "data:image/png;base64," + Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]).toString("base64");

test("snapshot data URL becomes a PNG file", async () => {
  const blob = dataUrlToBlob(PNG);
  assert.equal(blob.type, "image/png");
  assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())], [0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const file = snapshotFile(PNG);
  assert.equal(file.name, SNAPSHOT_FILENAME);
});

test("share sheet receives the snapshot file when supported", async () => {
  let shared = null;
  const downloads = [];
  const nav = { canShare: (d) => Array.isArray(d.files) && d.files.length === 1, share: async (d) => { shared = d; } };
  const outcome = await shareOrDownloadSnapshot(PNG, nav, (u) => downloads.push(u));
  assert.equal(outcome, "shared");
  assert.equal(shared.files[0].name, SNAPSHOT_FILENAME);
  assert.equal(downloads.length, 0);
});

test("falls back to download when file sharing is unsupported", async () => {
  const downloads = [];
  assert.equal(await shareOrDownloadSnapshot(PNG, {}, (u) => downloads.push(u)), "downloaded");
  assert.equal(await shareOrDownloadSnapshot(PNG, { share: async () => {}, canShare: () => false }, (u) => downloads.push(u)), "downloaded");
  assert.equal(downloads.length, 2);
});

test("cancelled share does not download; failed share downloads", async () => {
  const downloads = [];
  const abort = Object.assign(new Error("cancel"), { name: "AbortError" });
  const navCancel = { canShare: () => true, share: async () => { throw abort; } };
  assert.equal(await shareOrDownloadSnapshot(PNG, navCancel, (u) => downloads.push(u)), "cancelled");
  assert.equal(downloads.length, 0);
  const navFail = { canShare: () => true, share: async () => { throw new Error("nope"); } };
  assert.equal(await shareOrDownloadSnapshot(PNG, navFail, (u) => downloads.push(u)), "downloaded");
  assert.equal(downloads.length, 1);
});

function memStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), map };
}

test("last check stores only total Pi and time, and survives damaged data", () => {
  const s = memStorage();
  assert.equal(readLastCheck(s), null);
  assert.equal(writeLastCheck(s, 12.5, new Date("2026-12-26T10:00:00Z")), true);
  assert.deepEqual(Object.keys(JSON.parse(s.map.get(LAST_CHECK_KEY))).sort(), ["at", "totalPi"]);
  assert.equal(readLastCheck(s).totalPi, 12.5);
  for (const bad of ["{", "null", "[]", JSON.stringify({ totalPi: "5", at: "2026-12-26T10:00:00Z" }), JSON.stringify({ totalPi: 5, at: "not a date" }), JSON.stringify({ totalPi: -1, at: "2026-12-26T10:00:00Z" })]) {
    assert.equal(readLastCheck(memStorage({ [LAST_CHECK_KEY]: bad })), null);
  }
  const throwing = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("quota"); } };
  assert.equal(readLastCheck(throwing), null);
  assert.equal(writeLastCheck(throwing, 1, new Date()), false);
});

test("change line is Pi-only and handles up, down, and no change", () => {
  const prev = { totalPi: 10, at: "2026-12-26T10:00:00Z" };
  const up = describePortfolioChange(prev, "12.2500000");
  assert.match(up, /^Up 2\.25 Pi since your last check/);
  assert.match(describePortfolioChange(prev, "9"), /^Down 1 Pi/);
  assert.match(describePortfolioChange(prev, "10.0000000"), /^No change/);
  assert.equal(describePortfolioChange(null, "10"), null);
  assert.equal(describePortfolioChange(prev, "abc"), null);
  for (const line of [up, describePortfolioChange(prev, "9")]) {
    assert.ok(!line.includes("$") && !/usd/i.test(line) && !line.includes("\u03c0"));
  }
  assert.equal(parsePi("1,234.5"), 1234.5);
  assert.equal(parsePi("-3"), null);
});

test("price trend is a percent change, never a dollar value", () => {
  const trend = priceTrendPercent([{ t: "a", usd: 0.5 }, { t: "b", usd: 0.55 }, { t: "c", usd: 0.45 }]);
  assert.deepEqual(trend.map((p) => p.changePct), [0, 10, -10]);
  assert.deepEqual(priceTrendPercent([]), []);
  assert.deepEqual(priceTrendPercent([{ t: "a", usd: 0 }]), []);
});

test("no user-facing USD wording remains on home or portfolio", () => {
  for (const file of ["../src/pages/home.tsx", "../src/pages/intel.tsx"]) {
    const src = readFileSync(new URL(file, import.meta.url), "utf8");
    const strings = src.split("\n").filter((line) => !/^\s*(\/\/|\*)/.test(line));
    for (const line of strings) {
      assert.ok(!/USD estimate|indicative USD|USD tracking|USD view/.test(line), file + ": " + line);
    }
  }
  const intel = readFileSync(new URL("../src/pages/intel.tsx", import.meta.url), "utf8");
  assert.ok(!intel.includes('dataKey="usd"'));
});
