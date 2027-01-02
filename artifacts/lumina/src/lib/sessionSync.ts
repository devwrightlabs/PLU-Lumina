// Cross-tab sign-out and "Clear saved checks" for PLU-Lumina.
//
// localStorage is shared by every tab, but each tab keeps its own in-memory session and Portfolio screen.
// When one tab signs out or clears saved checks, the other tabs must follow.
//
// Two markers in localStorage carry those actions to other tabs:
//   lumina-signout-marker       rewritten on every sign-out
//   lumina-clear-checks-marker  rewritten on every "Clear saved checks"
// Other tabs hear the change through the window "storage" event. A tab that was asleep or frozen can miss
// that event, so every tab also remembers the markers it last saw and compares them again when it wakes
// (visibilitychange, focus, pageshow) and right before a portfolio load writes a saved check.
// The markers hold only a random id and a time. No user id, wallet address, or balance is stored.

export const SIGN_OUT_MARKER_KEY = "lumina-signout-marker";
export const CLEAR_CHECKS_MARKER_KEY = "lumina-clear-checks-marker";
const SESSION_STORAGE_KEY = "lumina-state";

export type SessionMarkers = { signOut: string | null; clearChecks: string | null };

type MarkerStorage = Pick<Storage, "getItem" | "setItem">;

function browserStorage(): MarkerStorage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function readKey(storage: MarkerStorage | null, key: string): string | null {
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

export function readSessionMarkers(storage: MarkerStorage | null = browserStorage()): SessionMarkers {
  return {
    signOut: readKey(storage, SIGN_OUT_MARKER_KEY),
    clearChecks: readKey(storage, CLEAR_CHECKS_MARKER_KEY),
  };
}

function newMarkerValue(): string {
  const id =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2) + Date.now().toString(36);
  return id + ":" + Date.now();
}

function writeMarker(key: string): void {
  const storage = browserStorage();
  if (!storage) return;
  try {
    storage.setItem(key, newMarkerValue());
  } catch {
    // Storage blocked; nothing to share with other tabs.
  }
}

/** Markers this tab has already accounted for. */
let seen: SessionMarkers = readSessionMarkers();

/** Records the current markers as seen, for example right after this tab signs in. */
export function acceptCurrentMarkers(): void {
  seen = readSessionMarkers();
}

/** Called by the tab where the user pressed Sign out, before it clears its own session. */
export function markSignedOut(): void {
  writeMarker(SIGN_OUT_MARKER_KEY);
  seen = { ...seen, signOut: readSessionMarkers().signOut };
}

/** Called by the tab where the user pressed Clear saved checks. */
export function markSavedChecksCleared(): void {
  writeMarker(CLEAR_CHECKS_MARKER_KEY);
  seen = { ...seen, clearChecks: readSessionMarkers().clearChecks };
}

/** True when another tab signed out or cleared saved checks since this tab last caught up. */
export function markersChangedElsewhere(): boolean {
  const now = readSessionMarkers();
  return now.signOut !== seen.signOut || now.clearChecks !== seen.clearChecks;
}

/** True for a saved signed-in Pi session, false for an explicitly disconnected one, null if unknown. */
export function storedSessionConnected(storage: MarkerStorage | null = browserStorage()): boolean | null {
  const raw = readKey(storage, SESSION_STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { state?: { piSession?: { status?: unknown } } };
    const status = parsed?.state?.piSession?.status;
    if (status === "connected") return true;
    if (status === "idle" || status === "connecting" || status === "error") return false;
    return null;
  } catch {
    return null;
  }
}

export type SessionSyncHandlers = {
  /** Another tab signed out. Clear this tab's session without writing a new marker. */
  onRemoteSignOut: () => void;
  /** Another tab cleared saved checks (or signed out). Drop in-flight loads and stale notes. */
  onRemoteClear: () => void;
  isSignedIn: () => boolean;
};

/**
 * Compares the stored markers with the ones this tab last saw and applies anything another tab did.
 * Safe to call often: it does nothing when the markers are unchanged.
 */
export function syncFromOtherTabs(handlers: SessionSyncHandlers): void {
  const now = readSessionMarkers();
  const signedOutElsewhere = now.signOut !== seen.signOut;
  const clearedElsewhere = now.clearChecks !== seen.clearChecks;
  // The sign-out marker is written before the signing-out tab saves its cleared session, so the marker's
  // storage event can arrive while the saved session still says connected. The saved session changing to
  // signed out fires its own storage event afterwards, when the markers are already seen, so the saved
  // session is checked on every sync.
  const remoteSignOut = storedSessionConnected() === false && handlers.isSignedIn();
  if (!signedOutElsewhere && !clearedElsewhere && !remoteSignOut) return;
  seen = now;
  if (remoteSignOut) handlers.onRemoteSignOut();
  // If someone signed in again after that sign-out, the saved session is connected again and is kept.
  handlers.onRemoteClear();
}

let installed: SessionSyncHandlers | null = null;

/** Starts listening for other tabs. Called once when the app mounts. */
export function installSessionSync(handlers: SessionSyncHandlers): () => void {
  if (typeof window === "undefined") return () => {};
  installed = handlers;
  acceptCurrentMarkers();
  const sync = () => syncFromOtherTabs(handlers);
  const onStorage = (event: StorageEvent) => {
    try {
      if (event.storageArea && event.storageArea !== window.localStorage) return;
    } catch {
      // If browser storage is blocked, still sync: unknown stored state never changes the session.
    }
    if (
      event.key === null ||
      event.key === SIGN_OUT_MARKER_KEY ||
      event.key === CLEAR_CHECKS_MARKER_KEY ||
      event.key === SESSION_STORAGE_KEY
    ) {
      sync();
    }
  };
  const onVisible = () => {
    if (document.visibilityState === "visible") sync();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener("focus", sync);
  window.addEventListener("pageshow", sync);
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("focus", sync);
    window.removeEventListener("pageshow", sync);
    document.removeEventListener("visibilitychange", onVisible);
    if (installed === handlers) installed = null;
  };
}

/** Snapshot of both markers, taken when a portfolio load starts. */
export function sessionMarkerSnapshot(): string {
  const now = readSessionMarkers();
  return JSON.stringify([now.signOut, now.clearChecks]);
}

/**
 * Checked before a portfolio load writes its saved check, including after the async key hashing.
 * False when any tab signed out or cleared saved checks since this load started. If this tab has not
 * caught up yet (for example it was asleep and missed the storage event), it catches up now.
 */
export function allowSavedCheckWrite(startedWith: string): boolean {
  if (installed && markersChangedElsewhere()) syncFromOtherTabs(installed);
  return sessionMarkerSnapshot() === startedWith;
}
