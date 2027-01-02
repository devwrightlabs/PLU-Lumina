import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import type { PiSession } from "../types/lumina";
import { clearSavedPortfolioChecks, portfolioLoadGate } from "./portfolioChange.ts";
import { clearRecentScans } from "./shieldCard.ts";
import { acceptCurrentMarkers, markSignedOut } from "./sessionSync.ts";
import { safeLocalStorage } from "./safeStorage.ts";

interface LuminaState {
  piSession: PiSession;
  setPiSession: (session: Partial<PiSession>) => void;
  clearPiSession: () => void;
  /** Another tab signed out. Clears this tab without writing a new sign-out marker. */
  applyRemoteSignOut: () => void;
}

const DEFAULT_SESSION: PiSession = {
  status: "idle",
  user: null,
  luminaJwt: null,
  message: null,
};

export const useLuminaStore = create<LuminaState>()(
  persist(
    (set) => ({
      piSession: DEFAULT_SESSION,
      setPiSession: (patch) => {
        // A fresh sign-in in this tab accepts whatever other tabs did before it.
        if (patch.status === "connected") acceptCurrentMarkers();
        set((state) => ({
          piSession: { ...state.piSession, ...patch },
        }));
      },
      clearPiSession: () => {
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
