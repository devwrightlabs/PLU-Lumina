import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import type { PiSession } from "../types/lumina";
import { clearSavedPortfolioChecks, portfolioLoadGate } from "./portfolioChange.ts";
import { clearRecentScans } from "./shieldCard.ts";
import { acceptCurrentMarkers, markSignedOut } from "./sessionSync.ts";
import { clearPendingSignOut, completeLocalSignOut, readSignOutMarker } from "./pendingSignOut.ts";
import { safeLocalStorage } from "./safeStorage.ts";

interface LuminaState {
  piSession: PiSession;
  setPiSession: (session: Partial<PiSession>) => void;
  clearPiSession: () => void;
  /** Another tab signed out. Clears this tab without writing a new sign-out marker. */
  applyRemoteSignOut: () => void;
}

function newSessionId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  } catch {
    // Fall through to a random id.
  }
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

const DEFAULT_SESSION: PiSession = {
  status: "idle",
  user: null,
  luminaJwt: null,
  message: null,
};

export const useLuminaStore = create<LuminaState>()(
  persist(
    (set, get) => ({
      piSession: DEFAULT_SESSION,
      setPiSession: (patch) => {
        // A fresh sign-in in this tab accepts whatever other tabs did before it.
        if (patch.status === "connected") {
          acceptCurrentMarkers();
          clearPendingSignOut();
        }
        set((state) => {
          const piSession = { ...state.piSession, ...patch };
          // Stamp each new sign-in so a sign-out that could not be saved can tell this session
          // apart from a newer sign-in made later in another tab.
          if (patch.status === "connected" && state.piSession.status !== "connected") {
            piSession.sessionId = newSessionId();
            piSession.signedInAt = Date.now();
          }
          return { piSession };
        });
      },
      clearPiSession: () => {
        // Read the previous session and marker before writing the new sign-out marker.
        const previous = get().piSession;
        const markerBefore = readSignOutMarker();
        // Sign-out removes every saved "since your last check" balance from this device.
        // Any portfolio load still in flight (even if the user left Portfolio) must not write a saved check back.
        portfolioLoadGate.invalidate();
        markSignedOut(); // tell other tabs, even sleeping ones
        try {
          const storage = typeof window !== "undefined" ? safeLocalStorage : null;
          clearSavedPortfolioChecks(storage);
          // Recent Shield scans hold the messages, wallet addresses, and links this person checked.
          if (storage) clearRecentScans(storage);
        } catch {
          // Storage blocked; the session is still cleared.
        }
        set({ piSession: DEFAULT_SESSION });
        // If storage could not record the sign-out, remember it and tell other tabs another way.
        completeLocalSignOut(previous, markerBefore);
      },
      applyRemoteSignOut: () => {
        portfolioLoadGate.invalidate();
        try {
          const storage = typeof window !== "undefined" ? safeLocalStorage : null;
          clearSavedPortfolioChecks(storage);
          if (storage) clearRecentScans(storage);
        } catch {
          // Storage blocked; the in-memory session is still cleared.
        }
        set({ piSession: DEFAULT_SESSION });
      },
    }),
    {
      name: "lumina-state",
      storage: createJSONStorage(() => safeLocalStorage),
      skipHydration: true,
      partialize: (state) => ({
        piSession: state.piSession.status === "connected" ? state.piSession : DEFAULT_SESSION,
      }),
      onRehydrateStorage: () => (state) => {
        if (state && state.piSession.status !== "connected") {
          state.piSession = DEFAULT_SESSION;
        }
      },
    },
  ),
);
