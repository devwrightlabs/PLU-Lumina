import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  LAST_CHECK_PREFIX,
  portfolioLoadGate,
  recordPortfolioCheck,
} from "../src/lib/portfolioChange.ts";
import { RECENT_SCANS_KEY } from "../src/lib/shieldCard.ts";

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
const load = (total, addresses) => ({ totalPi: total, wallets: addresses.map((address) => ({ address, balance: total, unreachable: false })) });
const savedCount = (s) => [...s.map.keys()].filter((k) => k.startsWith(LAST_CHECK_PREFIX)).length;

test("the shared portfolio load gate survives leaving the page and sign-out invalidates it", async () => {
  const memory = memStorage({
    [RECENT_SCANS_KEY]: JSON.stringify([{ target: "GAAA", risk: "LOW", score: 90, finding: "ok", at: new Date().toISOString() }]),
  });
  globalThis.localStorage = memory;
  globalThis.window = { localStorage: memory };
  const { useLuminaStore } = await import("../src/lib/store.ts");
  useLuminaStore.getState().setPiSession({ status: "connected", user: { uid: "alice", username: "alice", walletAddress: null }, luminaJwt: "t" });

  // A load starts on Portfolio; the page then unmounts. The same gate object is still reachable.
  const inFlight = portfolioLoadGate.begin();
  assert.equal(portfolioLoadGate.isCurrent(inFlight), true);
  useLuminaStore.getState().clearPiSession();
  assert.equal(portfolioLoadGate.isCurrent(inFlight), false);
  const late = await recordPortfolioCheck(memory, {
    requested: [A],
    userId: "uid:alice",
    result: load("42", [A]),
    at: new Date(),
    stillCurrent: () => portfolioLoadGate.isCurrent(inFlight),
  });
  assert.equal(late, null);
  assert.equal(savedCount(memory), 0);
  // Recent Shield scans are user-specific, so sign-out removes them.
  assert.equal(memory.getItem(RECENT_SCANS_KEY), null);

  const intel = readFileSync(new URL("../src/pages/intel.tsx", import.meta.url), "utf8");
  assert.ok(intel.includes("const loadGate = portfolioLoadGate;"));
  assert.equal(intel.includes("useRef(createPortfolioLoadGate())"), false);
  assert.match(intel, /walletSetKey/);
});
