// Pending sign-out for a tab whose localStorage could not be written when the user signed out.
//
// If the signing-out tab cannot write localStorage, the sign-out marker and the signed-out lumina-state
// never reach real storage. Other tabs keep the old session, and this tab signs itself back in from the
// old stored session after storage recovers and the page reloads.
//
// So the tab records a pending sign-out in memory and, when writable, in sessionStorage (which survives a
// reload of this tab). The sign-out is also broadcast on a BroadcastChannel so other tabs sign out without
// storage events. On startup, storage recovery, focus, visibilitychange and pageshow, the pending sign-out
// is written to real storage (signed-out lumina-state plus a new sign-out marker) unless real storage now
// holds a different session, such as a fresh sign-in in another tab. That newer session is never wiped.
//
// The pending record holds only a time, a random session id and a short hash. No user id, token or address.

import { SIGN_OUT_MARKER_KEY } from "./sessionSync.ts";

export const PENDING_SIGN_OUT_KEY = "lumina-pending-signout";
export const SIGN_OUT_CHANNEL = "lumina-session";
export const LOCAL_ONLY_SIGN_OUT_EVENT = "lumina-signout-local-only";
const SESSION_KEY = "lumina-state";
const SIGNED_OUT_STATE = JSON.stringify({
  state: { piSession: { status: "idle", user: null, luminaJwt: null, message: null } },
  version: 0,
});

export type SessionIdentity = {
  status?: unknown;
  sessionId?: unknown;
  signedInAt?: unknown;
  luminaJwt?: unknown;
  user?: { uid?: unknown } | null;
};

type PendingSignOut = {
  at: number;
  sessionId: string | null;
  signedInAt: number | null;
  fingerprint: string | null;
};

let memoryPending: PendingSignOut | null = null;
let installed = false;
let channel: BroadcastChannel | null = null;
let channelTried = false;

function hash(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

function fingerprintOf(session: SessionIdentity | null | undefined): string | null {
  if (!session || session.status !== "connected") return null;
  const uid = typeof session.user?.uid === "string" ? session.user.uid : "";
  const jwt = typeof session.luminaJwt === "string" ? session.luminaJwt : "";
  if (!uid && !jwt) return null;
  return hash(uid + "\u0000" + jwt);
}

function nativeStorage(kind: "localStorage" | "sessionStorage"): Storage | null {
  try {
    if (typeof window === "undefined") return null;
    return window[kind] ?? null;
  } catch {
    return null;
  }
}

function parsePending(raw: string | null): PendingSignOut | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<PendingSignOut>;
    if (!value || typeof value.at !== "number") return null;
    return {
      at: value.at,
      sessionId: typeof value.sessionId === "string" ? value.sessionId : null,
      signedInAt: typeof value.signedInAt === "number" ? value.signedInAt : null,
      fingerprint: typeof value.fingerprint === "string" ? value.fingerprint : null,
    };
  } catch {
    return null;
  }
}

function readPending(): PendingSignOut | null {
  if (memoryPending) return memoryPending;
  const storage = nativeStorage("sessionStorage");
  if (!storage) return null;
  try {
    memoryPending = parsePending(storage.getItem(PENDING_SIGN_OUT_KEY));
  } catch {
    // sessionStorage blocked; only the in-memory record exists.
  }
  return memoryPending;
}

function savePending(pending: PendingSignOut | null): void {
  memoryPending = pending;
  const storage = nativeStorage("sessionStorage");
  if (storage) {
    try {
      if (pending) storage.setItem(PENDING_SIGN_OUT_KEY, JSON.stringify(pending));
      else storage.removeItem(PENDING_SIGN_OUT_KEY);
    } catch {
      // sessionStorage blocked; the in-memory record still applies while this page stays open.
    }
  }
  if (!pending) {
    try {
      if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
        window.dispatchEvent(new Event(PENDING_SIGN_OUT_CLEARED_EVENT));
      }
    } catch {
      // Mocked environments may not support events.
    }
  }
}

export function hasPendingSignOut(): boolean {
  return readPending() !== null;
}

export const PENDING_SIGN_OUT_CLEARED_EVENT = "lumina-signout-notice-cleared";

/** A fresh sign-in in this tab replaces any sign-out this tab had not yet saved. */
export function clearPendingSignOut(): void {
  readPending();
  savePending(null);
}

function readStoredSession(): { readable: boolean; session: SessionIdentity | null } {
  const storage = nativeStorage("localStorage");
  if (!storage) return { readable: false, session: null };
  let raw: string | null;
  try {
    raw = storage.getItem(SESSION_KEY);
  } catch {
    return { readable: false, session: null };
  }
  if (!raw) return { readable: true, session: null };
  try {
    const parsed = JSON.parse(raw) as { state?: { piSession?: SessionIdentity } };
    return { readable: true, session: parsed?.state?.piSession ?? null };
  } catch {
    return { readable: true, session: null };
  }
}

/** True when the stored session is not the one that was signed out, so it must be kept. */
export function storedSessionIsDifferent(stored: SessionIdentity | null, pending: PendingSignOut): boolean {
  if (!stored || stored.status !== "connected") return false;
  const storedId = typeof stored.sessionId === "string" ? stored.sessionId : null;
  if (storedId && pending.sessionId) return storedId !== pending.sessionId;
  if (storedId && !pending.sessionId) {
    // Sessions stamped by this version are newer than an unstamped session that was signed out.
    return true;
  }
  const storedAt = typeof stored.signedInAt === "number" ? stored.signedInAt : null;
  if (storedAt !== null && storedAt > pending.at) return true;
  const storedPrint = fingerprintOf(stored);
  if (pending.fingerprint && storedPrint) return storedPrint !== pending.fingerprint;
  // Unknown identity: keep the stored session rather than risk wiping a newer sign-in.
  return true;
}

function newMarkerValue(): string {
  const id =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2) + Date.now().toString(36);
  return id + ":" + Date.now();
}

export type PendingFlushResult = "none" | "blocked" | "written" | "kept-newer";

/**
 * Writes a pending sign-out to real storage once localStorage is writable again.
 * Returns "kept-newer" when real storage holds a different (newer) session, which is left untouched.
 */
export function flushPendingSignOut(): PendingFlushResult {
  const pending = readPending();
  if (!pending) return "none";
  const stored = readStoredSession();
  if (!stored.readable) return "blocked";
  const storage = nativeStorage("localStorage");
  if (!storage) return "blocked";
  if (storedSessionIsDifferent(stored.session, pending)) {
    savePending(null);
    return "kept-newer";
  }
  try {
    if (stored.session && stored.session.status === "connected") storage.setItem(SESSION_KEY, SIGNED_OUT_STATE);
    else if (stored.session === null) {
      // Nothing stored, or an unreadable value: make sure no old session can come back.
      const raw = storage.getItem(SESSION_KEY);
      if (raw) storage.removeItem(SESSION_KEY);
    }
    storage.setItem(SIGN_OUT_MARKER_KEY, newMarkerValue());
    // Confirm the write really landed.
    const after = readStoredSession();
    if (!after.readable || (after.session && after.session.status === "connected")) return "blocked";
  } catch {
    return "blocked";
  }
  savePending(null);
  return "written";
}

function getChannel(): BroadcastChannel | null {
  if (channelTried) return channel;
  channelTried = true;
  try {
    if (typeof BroadcastChannel !== "function") return null;
    channel = new BroadcastChannel(SIGN_OUT_CHANNEL);
    // Node keeps the process alive while a channel is open; browsers have no unref.
    (channel as unknown as { unref?: () => void }).unref?.();
    channel.onmessage = (event: MessageEvent) => {
      const data = event.data as { type?: unknown; session?: SessionIdentity | null; fingerprint?: unknown } | null;
      if (!data || data.type !== "sign-out") return;
      const signedOut =
        data.session && typeof data.session === "object"
          ? { ...data.session, fingerprint: typeof data.fingerprint === "string" ? data.fingerprint : null }
          : null;
      for (const listener of remoteListeners) {
        try {
          listener(signedOut);
        } catch {
          // A listener failure must not break the others.
        }
      }
    };
  } catch {
    channel = null;
  }
  return channel;
}

type RemoteSignOutListener = (signedOut: SessionIdentity | null) => void;
const remoteListeners = new Set<RemoteSignOutListener>();

/**
 * True when this tab's session is the one that was signed out elsewhere.
 * A tab holding a different session (another user, or a newer sign-in) keeps it.
 */
export function broadcastSignsOutSession(
  current: SessionIdentity | null | undefined,
  signedOut: (SessionIdentity & { fingerprint?: unknown }) | null,
): boolean {
  if (!current || current.status !== "connected") return false;
  if (!signedOut) return true;
  const currentId = typeof current.sessionId === "string" ? current.sessionId : null;
  const signedOutId = typeof signedOut.sessionId === "string" ? signedOut.sessionId : null;
  if (currentId && signedOutId) return currentId === signedOutId;
  if (currentId && !signedOutId) return false;
  // Sessions saved before sign-ins were stamped: compare a hash of the user and token.
  const currentPrint = fingerprintOf(current);
  const signedOutPrint = typeof signedOut.fingerprint === "string" ? signedOut.fingerprint : null;
  if (currentPrint && signedOutPrint) return currentPrint === signedOutPrint;
  return true;
}

/** Called by tabs that receive a sign-out broadcast. */
export function onBroadcastSignOut(listener: RemoteSignOutListener): () => void {
  remoteListeners.add(listener);
  getChannel();
  return () => remoteListeners.delete(listener);
}

function broadcastSignOut(previous: SessionIdentity | null | undefined): boolean {
  const ch = getChannel();
  if (!ch) return false;
  try {
    // Only the random session id and sign-in time are sent. No user id, token or address.
    ch.postMessage({
      type: "sign-out",
      at: Date.now(),
      session: {
        status: "connected",
        sessionId: typeof previous?.sessionId === "string" ? previous.sessionId : undefined,
        signedInAt: typeof previous?.signedInAt === "number" ? previous.signedInAt : undefined,
      },
      fingerprint: fingerprintOf(previous ?? null),
    });
    return true;
  } catch {
    return false;
  }
}

function realSignOutSaved(markerBefore: string | null): boolean {
  const storage = nativeStorage("localStorage");
  if (!storage) return false;
  try {
    const marker = storage.getItem(SIGN_OUT_MARKER_KEY);
    if (!marker || marker === markerBefore) return false;
    const raw = storage.getItem(SESSION_KEY);
    if (!raw) return true;
    const status = (JSON.parse(raw) as { state?: { piSession?: { status?: unknown } } })?.state?.piSession?.status;
    return status !== "connected";
  } catch {
    return false;
  }
}

export function readSignOutMarker(): string | null {
  const storage = nativeStorage("localStorage");
  if (!storage) return null;
  try {
    return storage.getItem(SIGN_OUT_MARKER_KEY);
  } catch {
    return null;
  }
}

/**
 * Called after this tab signed out and saved its cleared session.
 * markerBefore is the sign-out marker read before the sign-out started.
 */
export function completeLocalSignOut(previous: SessionIdentity | null | undefined, markerBefore: string | null): void {
  const saved = realSignOutSaved(markerBefore);
  const delivered = broadcastSignOut(previous);
  if (saved) {
    clearPendingSignOut();
    return;
  }
  savePending({
    at: Date.now(),
    sessionId: typeof previous?.sessionId === "string" ? previous.sessionId : null,
    signedInAt: typeof previous?.signedInAt === "number" ? previous.signedInAt : null,
    fingerprint: fingerprintOf(previous ?? null),
  });
  installPendingSignOutFlush();
  if (!delivered && typeof window !== "undefined") {
    try {
      window.dispatchEvent(new CustomEvent(LOCAL_ONLY_SIGN_OUT_EVENT));
    } catch {
      // No window; nothing to show.
    }
  }
}

/** Retries a pending sign-out at startup and whenever this tab wakes or storage changes. */
export function installPendingSignOutFlush(): void {
  if (installed || typeof window === "undefined") return;
  if (typeof window.addEventListener !== "function") return;
  installed = true;
  const retry = () => {
    try {
      flushPendingSignOut();
    } catch {
      // Keep the pending sign-out for the next retry.
    }
  };
  const onVisible = () => {
    if (document.visibilityState === "visible") retry();
  };
  // Capture phase so the signed-out state is written before other listeners read storage.
  window.addEventListener("focus", retry, true);
  window.addEventListener("pageshow", retry, true);
  window.addEventListener("storage", retry, true);
  document.addEventListener("visibilitychange", onVisible, true);
  retry();
}
