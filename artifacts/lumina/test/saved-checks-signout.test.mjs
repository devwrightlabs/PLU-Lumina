import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  LAST_CHECK_PREFIX,
  LEGACY_LAST_CHECK_KEY,
  createPortfolioLoadGate,
  recordPortfolioCheck,
  clearSavedPortfolioChecks,
  lastCheckKey,
  readLastCheck,
} from "../src/lib/portfolioChange.ts";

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
const T1 = new Date("2026-12-26T10:00:00Z");
const T2 = new Date("2026-12-27T10:00:00Z");
const load = (total, addresses) => ({ totalPi: total, wallets: addresses.map((address) => ({ address, balance: "1.0000000", unreachable: false })) });

test("a newer portfolio load makes an earlier response stale", () => {
  const gate = createPortfolioLoadGate();
  const first = gate.begin();
  const second = gate.begin();
  assert.equal(gate.isCurrent(first), false);
  assert.equal(gate.isCurrent(second), true);
  gate.invalidate();
  assert.equal(gate.isCurrent(second), false);
  const third = gate.begin();
  assert.equal(gate.isCurrent(third), true);
  assert.equal(gate.isCurrent(second), false);
});

test("an out-of-order portfolio response does not replace the newer saved check", async () => {
  const s = memStorage();
  const gate = createPortfolioLoadGate();
  const userId = "uid:alice";
  const older = gate.begin();
  const newer = gate.begin();

  const newerNote = await recordPortfolioCheck(s, {
    requested: [A],
    userId,
    result: load("80", [A]),
    at: T2,
    stillCurrent: () => gate.isCurrent(newer),
  });
  assert.equal(newerNote, null);
  const key = await lastCheckKey([A], userId);
  assert.equal(readLastCheck(s, key).totalPi, 80);

  const olderNote = await recordPortfolioCheck(s, {
    requested: [A],
    userId,
    result: load("10", [A]),
    at: T1,
    stillCurrent: () => gate.isCurrent(older),
  });
  assert.equal(olderNote, null);
  assert.equal(readLastCheck(s, key).totalPi, 80);
  assert.equal(readLastCheck(s, key).at, T2.toISOString());
});

test("clearing saved checks drops every saved check and blocks a load that finishes afterward", async () => {
  const s = memStorage({ [LEGACY_LAST_CHECK_KEY]: "{}", unrelated: "keep" });
  const gate = createPortfolioLoadGate();
  await recordPortfolioCheck(s, { requested: [A], userId: "uid:alice", result: load("5", [A]), at: T1 });
  await recordPortfolioCheck(s, { requested: [B], userId: "anonymous", result: load("9", [B]), at: T1 });
  const inFlight = gate.begin();
  clearSavedPortfolioChecks(s);
  gate.invalidate();
  assert.deepEqual([...s.map.keys()], ["unrelated"]);
  const late = await recordPortfolioCheck(s, {
    requested: [A],
    userId: "uid:alice",
    result: load("5", [A]),
    at: T2,
    stillCurrent: () => gate.isCurrent(inFlight),
  });
  assert.equal(late, null);
  assert.equal([...s.map.keys()].some((k) => k.startsWith(LAST_CHECK_PREFIX)), false);

  const intel = readFileSync(new URL("../src/pages/intel.tsx", import.meta.url), "utf8");
  assert.match(intel, /data-clear-saved-checks/);
  assert.match(intel, /Clear saved checks/);
  assert.ok(intel.includes("clearSavedPortfolioChecks("));
});

test("sign-out clears the session and saved checks, and stays signed out after reload", async () => {
  const memory = memStorage();
  globalThis.localStorage = memory;
  globalThis.window = { localStorage: memory };
  const { useLuminaStore } = await import("../src/lib/store.ts");
  useLuminaStore.getState().setPiSession({
    status: "connected",
    user: { uid: "alice", username: "alice", walletAddress: null },
    luminaJwt: "token",
  });
  await recordPortfolioCheck(memory, { requested: [A], userId: "uid:alice", result: load("42", [A]), at: T1 });
  assert.equal([...memory.map.keys()].some((k) => k.startsWith(LAST_CHECK_PREFIX)), true);

  useLuminaStore.getState().clearPiSession();
  assert.equal(useLuminaStore.getState().piSession.status, "idle");
  assert.equal(useLuminaStore.getState().piSession.user, null);
  assert.equal(useLuminaStore.getState().piSession.luminaJwt, null);
  assert.equal([...memory.map.keys()].some((k) => k.startsWith(LAST_CHECK_PREFIX) || k === LEGACY_LAST_CHECK_KEY), false);

  const persisted = JSON.parse(memory.getItem("lumina-state"));
  assert.notEqual(persisted.state.piSession.status, "connected");
  assert.equal(persisted.state.piSession.luminaJwt, null);

  const button = readFileSync(new URL("../src/components/SignOutButton.tsx", import.meta.url), "utf8");
  assert.match(button, /clearPiSession/);
  assert.match(button, /Sign out/);
  assert.match(button, /status !== "connected"/);
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  assert.ok(app.includes("<SignOutButton />"));
});
