import test from "node:test";
import assert from "node:assert/strict";
import {
  installSessionSync,
  storedSessionConnected,
  syncFromOtherTabs,
  SIGN_OUT_MARKER_KEY,
} from "../src/lib/sessionSync.ts";

const session = (status) => JSON.stringify({ state: { piSession: { status, user: null, luminaJwt: null } }, version: 0 });

function memory(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (key) => map.has(key) ? map.get(key) : null,
    setItem: (key, value) => map.set(key, String(value)),
  };
}

function setup(t, markers = {}) {
  const storage = memory({ "lumina-state": session("connected"), ...markers });
  const win = new EventTarget();
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const define = (get) => Object.defineProperty(win, "localStorage", { configurable: true, get });
  define(() => storage);
  Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: win });
  Object.defineProperty(globalThis, "document", { configurable: true, writable: true, value: doc });
  const state = { signedIn: true, signOuts: 0, clears: 0 };
  const handlers = {
    isSignedIn: () => state.signedIn,
    onRemoteSignOut: () => { state.signedIn = false; state.signOuts++; },
    onRemoteClear: () => { state.clears++; },
  };
  const uninstall = installSessionSync(handlers);
  t.after(() => {
    globalThis.window = win;
    uninstall();
    delete globalThis.window;
    delete globalThis.document;
  });
  const wake = () => {
    win.dispatchEvent(new Event("focus"));
    doc.dispatchEvent(new Event("visibilitychange"));
    win.dispatchEvent(new Event("pageshow"));
    syncFromOtherTabs(handlers);
  };
  return { storage, define, state, wake };
}

test("(a) stays signed in when accessing localStorage or reading it throws", async (t) => {
  await t.test("localStorage getter throws", (t) => {
    const { define, state, wake } = setup(t);
    define(() => { throw new Error("SecurityError"); });
    assert.equal(storedSessionConnected(), null);
    wake();
    assert.equal(state.signedIn, true);
    assert.equal(state.signOuts, 0);
  });
  await t.test("getItem throws", (t) => {
    const { storage, state, wake } = setup(t);
    storage.getItem = () => { throw new Error("Storage unavailable"); };
    assert.equal(storedSessionConnected(), null);
    wake();
    assert.equal(state.signedIn, true);
    assert.equal(state.signOuts, 0);
  });
});

test("(b) stays signed in when localStorage is missing or undefined", async (t) => {
  await t.test("no window", (t) => {
    let signedIn = true;
    setup(t);
    delete globalThis.window;
    assert.equal(storedSessionConnected(), null);
    syncFromOtherTabs({
      isSignedIn: () => signedIn,
      onRemoteSignOut: () => { signedIn = false; },
      onRemoteClear: () => {},
    });
    assert.equal(signedIn, true);
  });
  for (const value of [undefined, null]) {
    await t.test(String(value), (t) => {
      const { define, state, wake } = setup(t);
      define(() => value);
      assert.equal(storedSessionConnected(), null);
      wake();
      assert.equal(state.signedIn, true);
      assert.equal(state.signOuts, 0);
    });
  }
  assert.equal(storedSessionConnected(null), null);
});

test("(c) stays signed in when the stored session is absent or malformed", async (t) => {
  const cases = [
    ["absent", null],
    ["empty", ""],
    ["malformed JSON", "{not json"],
    ["JSON null", "null"],
    ["no session", JSON.stringify({ state: {} })],
  ];
  for (const [name, value] of cases) {
    await t.test(name, (t) => {
      const { storage, state, wake } = setup(t);
      if (value === null) storage.map.delete("lumina-state");
      else storage.setItem("lumina-state", value);
      assert.equal(storedSessionConnected(), null);
      wake();
      assert.equal(state.signedIn, true);
      assert.equal(state.signOuts, 0);
    });
  }
});

test("(d) signs out when the stored session explicitly says disconnected", async (t) => {
  await t.test("session changes after the marker was seen", (t) => {
    const { storage, state, wake } = setup(t);
    assert.equal(storedSessionConnected(), true);
    wake();
    assert.equal(state.signedIn, true);
    storage.setItem("lumina-state", session("idle"));
    assert.equal(storedSessionConnected(), false);
    wake();
    assert.equal(state.signedIn, false);
    assert.equal(state.signOuts, 1);
    assert.equal(state.clears, 1);
  });
  await t.test("sign-out marker and disconnected session", (t) => {
    const { storage, state, wake } = setup(t);
    storage.setItem(SIGN_OUT_MARKER_KEY, "other-tab-signout");
    storage.setItem("lumina-state", session("idle"));
    wake();
    assert.equal(state.signedIn, false);
    assert.equal(state.signOuts, 1);
  });
});
