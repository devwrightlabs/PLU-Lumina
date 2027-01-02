import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { shareOrDownloadSnapshot, dataUrlToBlob, snapshotFile, SNAPSHOT_FILENAME } from "../src/lib/snapshotShare.ts";
import {
  LEGACY_LAST_CHECK_KEY,
  LAST_CHECK_PREFIX,
  readLastCheck,
  writeLastCheck,
  lastCheckKey,
  checkUserId,
  clearSavedPortfolioChecks,
  isCompletePortfolioLoad,
  recordPortfolioCheck,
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
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    key: (i) => [...map.keys()][i] ?? null,
    get length() { return map.size; },
    map,
  };
}

const A = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const B = "GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBK4M5";
const C = "GCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCN5Z";
const T1 = new Date("2026-12-26T10:00:00Z");
const T2 = new Date("2026-12-27T10:00:00Z");
const load = (total, addresses) => ({ totalPi: total, wallets: addresses.map((address) => ({ address, balance: "1.0000000", unreachable: false })) });

test("last check stores only total Pi and time under a hashed key, and survives damaged data", async () => {
  const s = memStorage();
  const key = await lastCheckKey([A], "uid:alice");
  assert.ok(key.startsWith(LAST_CHECK_PREFIX));
  assert.match(key.slice(LAST_CHECK_PREFIX.length), /^[0-9a-f]{64}$/);
  assert.equal(readLastCheck(s, key), null);
  assert.equal(writeLastCheck(s, key, 12.5, T1), true);
  assert.deepEqual(Object.keys(JSON.parse(s.map.get(key))).sort(), ["at", "totalPi"]);
  assert.equal(readLastCheck(s, key).totalPi, 12.5);
  for (const bad of ["{", "null", "[]", JSON.stringify({ totalPi: "5", at: "2026-12-26T10:00:00Z" }), JSON.stringify({ totalPi: 5, at: "not a date" }), JSON.stringify({ totalPi: -1, at: "2026-12-26T10:00:00Z" })]) {
    assert.equal(readLastCheck(memStorage({ [key]: bad }), key), null);
  }
  const throwing = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("quota"); } };
  assert.equal(readLastCheck(throwing, key), null);
  assert.equal(writeLastCheck(throwing, key, 1, new Date()), false);
  // The legacy device-wide key is never a valid target.
  assert.equal(writeLastCheck(s, LEGACY_LAST_CHECK_KEY, 1, T1), false);
  assert.equal(readLastCheck(s, LEGACY_LAST_CHECK_KEY), null);
});

test("saved keys and records never contain raw wallet addresses or the user id", async () => {
  const s = memStorage({ [LEGACY_LAST_CHECK_KEY]: JSON.stringify({ totalPi: 500, at: T1.toISOString() }) });
  await recordPortfolioCheck(s, { requested: [A, B], userId: "uid:alice", result: load("500", [A, B]), at: T1 });
  const dump = JSON.stringify([...s.map.entries()]);
  for (const secret of [A, B, "alice"]) assert.ok(!dump.includes(secret), secret);
  assert.ok(!s.map.has(LEGACY_LAST_CHECK_KEY), "legacy device-wide key removed");
  assert.equal(s.map.size, 1);
});

test("same wallet set, in any order, compares against its own previous check", async () => {
  const s = memStorage();
  const user = checkUserId({ uid: "alice" }, true);
  assert.equal(await recordPortfolioCheck(s, { requested: [A, B], userId: user, result: load("500.0000000", [A, B]), at: T1 }), null);
  assert.equal(await lastCheckKey([B, A, A], user), await lastCheckKey([A, B], user));
  const note = await recordPortfolioCheck(s, { requested: [B, A], userId: user, result: load("503.0000000", [B, A]), at: T2 });
  assert.match(note, /^Up 3 Pi since your last check/);
  assert.match(note, /\(was 500 Pi\)/);
});

test("a different wallet set never shows the previous set's balance", async () => {
  const s = memStorage({ [LEGACY_LAST_CHECK_KEY]: JSON.stringify({ totalPi: 500, at: T1.toISOString() }) });
  const user = checkUserId({ uid: "alice" }, true);
  await recordPortfolioCheck(s, { requested: [A, B], userId: user, result: load("500", [A, B]), at: T1 });
  // CTO repro: stored 500, then a load totalling 3 for other wallets must not say "Down 497 Pi ... (was 500 Pi)".
  assert.equal(await recordPortfolioCheck(s, { requested: [C], userId: user, result: load("3", [C]), at: T2 }), null);
  assert.equal(await recordPortfolioCheck(s, { requested: [A], userId: user, result: load("3", [A]), at: T2 }), null);
  // The first set keeps its own check.
  const back = await recordPortfolioCheck(s, { requested: [A, B], userId: user, result: load("500", [A, B]), at: T2 });
  assert.match(back, /^No change/);
});

test("switching Pi users on the same device does not show the other user's balance", async () => {
  const s = memStorage();
  const alice = checkUserId({ uid: "alice" }, true);
  const bob = checkUserId({ uid: "bob" }, true);
  assert.notEqual(alice, bob);
  assert.equal(checkUserId({ uid: "alice" }, false), "anonymous");
  assert.equal(checkUserId(null, true), "anonymous");
  await recordPortfolioCheck(s, { requested: [A], userId: alice, result: load("500", [A]), at: T1 });
  assert.equal(await recordPortfolioCheck(s, { requested: [A], userId: bob, result: load("3", [A]), at: T2 }), null);
  assert.equal(await recordPortfolioCheck(s, { requested: [A], userId: "anonymous", result: load("3", [A]), at: T2 }), null);
  const aliceAgain = await recordPortfolioCheck(s, { requested: [A], userId: alice, result: load("501", [A]), at: T2 });
  assert.match(aliceAgain, /^Up 1 Pi/);
});

test("sign-out clears every saved check, and the store clears them on sign-out", async () => {
  const s = memStorage({ [LEGACY_LAST_CHECK_KEY]: "{}", "unrelated": "keep" });
  await recordPortfolioCheck(s, { requested: [A], userId: "uid:alice", result: load("500", [A]), at: T1 });
  await recordPortfolioCheck(s, { requested: [B], userId: "uid:bob", result: load("7", [B]), at: T1 });
  assert.equal(s.map.size, 3);
  clearSavedPortfolioChecks(s);
  assert.deepEqual([...s.map.keys()], ["unrelated"]);
  assert.equal(await recordPortfolioCheck(s, { requested: [A], userId: "uid:alice", result: load("3", [A]), at: T2 }), null);
  const store = readFileSync(new URL("../src/lib/store.ts", import.meta.url), "utf8");
  const at = store.indexOf("clearPiSession: () => {");
  assert.ok(at > 0);
  assert.match(store.slice(at, store.indexOf("applyRemoteSignOut: () => {", at)), /clearSavedPortfolioChecks\(/);
});

test("partial or failed loads do not overwrite the saved check", async () => {
  const s = memStorage();
  const user = "uid:alice";
  await recordPortfolioCheck(s, { requested: [A, B], userId: user, result: load("500", [A, B]), at: T1 });
  const key = await lastCheckKey([A, B], user);
  const before = s.map.get(key);

  const unreachable = { totalPi: "3.0000000", wallets: [{ address: A, balance: "3.0000000", unreachable: false }, { address: B, balance: "0", unreachable: true }] };
  assert.equal(isCompletePortfolioLoad([A, B], unreachable), false);
  assert.equal(await recordPortfolioCheck(s, { requested: [A, B], userId: user, result: unreachable, at: T2 }), null);

  const missingWallet = { totalPi: "3.0000000", wallets: [{ address: A, balance: "3.0000000" }] };
  assert.equal(isCompletePortfolioLoad([A, B], missingWallet), false);
  assert.equal(await recordPortfolioCheck(s, { requested: [A, B], userId: user, result: missingWallet, at: T2 }), null);

  assert.equal(isCompletePortfolioLoad([A, B], { totalPi: "oops", wallets: load("1", [A, B]).wallets }), false);
  assert.equal(await recordPortfolioCheck(s, { requested: [A, B], userId: user, result: { totalPi: "oops", wallets: load("1", [A, B]).wallets }, at: T2 }), null);
  assert.equal(await recordPortfolioCheck(s, { requested: [A, B], userId: user, result: null, at: T2 }), null);

  // A failed request, even if an old result object is passed along.
  assert.equal(await recordPortfolioCheck(s, { requested: [A, B], userId: user, result: load("3", [A, B]), failed: true, at: T2 }), null);

  assert.equal(s.map.get(key), before);
  const next = await recordPortfolioCheck(s, { requested: [A, B], userId: user, result: load("490", [A, B]), at: T2 });
  assert.match(next, /^Down 10 Pi/);
  assert.match(next, /\(was 500 Pi\)/);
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
