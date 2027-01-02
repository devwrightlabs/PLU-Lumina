import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const self = fileURLToPath(import.meta.url);

async function scenario(mode) {
  const map = new Map();
  let quota = mode === "quota";
  const denied = () => { throw new DOMException("Storage blocked for test", "SecurityError"); };
  const raw = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      if (quota) throw new DOMException("Quota exceeded", "QuotaExceededError");
      map.set(k, String(v));
    },
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
    key: (i) => [...map.keys()][i] ?? null,
    get length() { return map.size; },
  };
  const win = new EventTarget();
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
  for (const kind of ["localStorage", "sessionStorage"]) {
    const descriptor = {
      configurable: true,
      get() {
        if (mode === "throws") return denied();
        if (mode === "undefined") return undefined;
        if (mode === "methods") return {
          getItem: denied, setItem: denied, removeItem: denied, clear: denied, key: denied,
          get length() { return denied(); },
        };
        return raw;
      },
    };
    Object.defineProperty(win, kind, descriptor);
    Object.defineProperty(globalThis, kind, descriptor);
  }
  globalThis.window = win;
  globalThis.document = doc;

  const safe = await import("../src/lib/safeStorage.ts");
  const { useLuminaStore } = await import("../src/lib/store.ts");
  const sync = await import("../src/lib/sessionSync.ts");
  const shield = await import("../src/lib/shieldCard.ts");
  const portfolio = await import("../src/lib/portfolioChange.ts");

  assert.ok(useLuminaStore.persist);
  await useLuminaStore.persist.rehydrate();
  assert.equal(useLuminaStore.getState().piSession.status, "idle");

  const uninstall = sync.installSessionSync({
    isSignedIn: () => useLuminaStore.getState().piSession.status === "connected",
    onRemoteSignOut: () => useLuminaStore.getState().applyRemoteSignOut(),
    onRemoteClear: () => {},
  });
  const wake = () => {
    win.dispatchEvent(new Event("focus"));
    doc.dispatchEvent(new Event("visibilitychange"));
  };

  wake();
  assert.equal(useLuminaStore.getState().piSession.status, "idle", "unknown storage must not sign in");

  assert.doesNotThrow(() => useLuminaStore.getState().setPiSession({
    status: "connected",
    user: { uid: "alice", username: "alice", walletAddress: null },
    luminaJwt: "token",
  }));
  assert.equal(useLuminaStore.getState().piSession.status, "connected");
  assert.equal(JSON.parse(safe.safeLocalStorage.getItem("lumina-state")).state.piSession.status, "connected");

  await useLuminaStore.persist.rehydrate();
  assert.equal(useLuminaStore.getState().piSession.status, "connected");
  wake();
  assert.equal(useLuminaStore.getState().piSession.status, "connected", "unavailable storage must not sign out");
  if (mode !== "quota") assert.equal(sync.storedSessionConnected(), null);

  for (const storage of [safe.safeLocalStorage, safe.safeSessionStorage]) {
    storage.setItem("test-key", "value");
    assert.equal(storage.getItem("test-key"), "value");
    const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i));
    assert.ok(keys.includes("test-key"));
    storage.removeItem("test-key");
    assert.equal(storage.getItem("test-key"), null);
  }

  shield.rememberRecentScan(safe.safeLocalStorage, { target: "example", risk: "LOW", score: 90, finding: "ok", at: new Date().toISOString() });
  assert.equal(shield.readRecentScans(safe.safeLocalStorage).length, 1);
  const checkKey = await portfolio.lastCheckKey(["GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF"], "uid:alice");
  assert.equal(portfolio.writeLastCheck(safe.safeLocalStorage, checkKey, 42, new Date()), true);
  assert.equal(portfolio.readLastCheck(safe.safeLocalStorage, checkKey)?.totalPi, 42);

  assert.doesNotThrow(() => useLuminaStore.getState().clearPiSession());
  assert.equal(useLuminaStore.getState().piSession.status, "idle");
  assert.equal(useLuminaStore.getState().piSession.user, null);
  assert.equal(JSON.parse(safe.safeLocalStorage.getItem("lumina-state")).state.piSession.status, "idle");
  assert.deepEqual(shield.readRecentScans(safe.safeLocalStorage), []);
  assert.equal(Array.from({ length: safe.safeLocalStorage.length }, (_, i) => safe.safeLocalStorage.key(i))
    .filter((k) => k?.startsWith(portfolio.LAST_CHECK_PREFIX)).length, 0);

  // If the browser becomes writable again, the next write replaces the memory fallback.
  quota = false;
  if (mode === "quota") {
    safe.safeLocalStorage.setItem("test-recover", "saved");
    assert.equal(map.get("test-recover"), "saved");
    map.set("test-recover", "changed by another tab");
    assert.equal(safe.safeLocalStorage.getItem("test-recover"), "changed by another tab");
    map.set("lumina-state", JSON.stringify({ state: { piSession: { status: "idle" } }, version: 0 }));
    safe.safeLocalStorage.setItem("lumina-state", JSON.stringify({ state: { piSession: { status: "idle" } } }));
    assert.equal(sync.storedSessionConnected(), false);
  }
  uninstall();
}

if (process.env.LUMINA_STORAGE_TEST_MODE) {
  await scenario(process.env.LUMINA_STORAGE_TEST_MODE);
} else {
  for (const [mode, label] of [
    ["throws", "storage access throws"],
    ["undefined", "storage is undefined"],
    ["quota", "setItem throws a quota error"],
    ["methods", "every storage method throws"],
  ]) {
    test(label + ": stores initialize and sign-in and sign-out work in memory", () => {
      const result = spawnSync(process.execPath, ["--experimental-strip-types", self], {
        env: { ...process.env, LUMINA_STORAGE_TEST_MODE: mode },
        encoding: "utf8",
        timeout: 20000,
      });
      assert.equal(result.status, 0, result.stdout + result.stderr);
      assert.doesNotMatch(result.stderr, /Uncaught|Error:/);
    });
  }
}
