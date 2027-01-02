import test from "node:test";
import assert from "node:assert/strict";
import { safeLocalStorage, createSafeStorage } from "../src/lib/safeStorage.ts";

function setup(t) {
  const map = new Map([["lumina-state", "old-signed-in"]]);
  const state = { writeFails: false, readFails: false, removeFails: false };
  const storage = {
    getItem(k) {
      if (state.readFails) throw new Error("read blocked");
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      if (state.writeFails) throw new DOMException("Quota exceeded", "QuotaExceededError");
      map.set(k, String(v));
    },
    removeItem(k) {
      if (state.removeFails) throw new Error("remove blocked");
      map.delete(k);
    },
    clear() { map.clear(); },
    key(i) { return [...map.keys()][i] ?? null; },
    get length() { return map.size; },
  };
  const win = Object.assign(new EventTarget(), { localStorage: storage });
  Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: win });
  t.after(() => {
    state.writeFails = false;
    state.readFails = false;
    state.removeFails = false;
    safeLocalStorage.clear();
    delete globalThis.window;
  });
  return { map, state, storage, win };
}

function fire(win, key, storageArea = null) {
  win.dispatchEvent(Object.assign(new Event("storage"), { key, storageArea }));
}

test("a storage event clears the lumina-state fallback so getItem reads real storage", (t) => {
  const { map, state, storage, win } = setup(t);
  state.writeFails = true;
  safeLocalStorage.setItem("lumina-state", "memory-session");
  assert.equal(map.has("lumina-state"), false, "failed save removes the previously stored sign-in");
  assert.equal(safeLocalStorage.getItem("lumina-state"), "memory-session");

  state.writeFails = false;
  map.set("lumina-state", "updated-by-other-tab");
  fire(win, "unrelated-key", storage);
  fire(win, "lumina-state", {});
  // Neither event should discard the fallback before the relevant localStorage event.
  // Avoid reading here because a successful read can also detect another tab's change.
  map.delete("lumina-state");
  assert.equal(safeLocalStorage.getItem("lumina-state"), "memory-session");

  map.set("lumina-state", "updated-by-other-tab");
  fire(win, "lumina-state", storage);
  assert.equal(safeLocalStorage.getItem("lumina-state"), "updated-by-other-tab");
});

test("a storage event clears the fallback even when the other tab deleted the key or cleared storage", async (t) => {
  for (const key of ["lumina-state", null]) {
    await t.test(String(key), (t) => {
      const { map, state, storage, win } = setup(t);
      state.writeFails = true;
      safeLocalStorage.setItem("lumina-state", "memory-session");
      state.writeFails = false;
      map.delete("lumina-state");
      fire(win, key, storage);
      assert.equal(safeLocalStorage.getItem("lumina-state"), null);
    });
  }
});

test("recovery reads preserve memory until real storage changes, and successful writes clear fallback", (t) => {
  const { map, state, storage } = setup(t);
  let unavailable = true;
  const safe = createSafeStorage(() => unavailable ? null : storage);
  map.delete("lumina-state");
  safe.setItem("lumina-state", "memory");
  assert.equal(safe.getItem("lumina-state"), "memory");

  unavailable = false;
  // A readable but empty store must not discard this tab's only copy.
  assert.equal(safe.getItem("lumina-state"), "memory");

  map.set("lumina-state", "other-tab");
  assert.equal(safe.getItem("lumina-state"), "other-tab");

  state.writeFails = true;
  safe.setItem("lumina-state", "memory-again");
  assert.equal(map.has("lumina-state"), false);
  assert.equal(safe.getItem("lumina-state"), "memory-again");

  state.writeFails = false;
  safe.setItem("lumina-state", "saved-again");
  map.set("lumina-state", "later-tab");
  assert.equal(safe.getItem("lumina-state"), "later-tab");
});
