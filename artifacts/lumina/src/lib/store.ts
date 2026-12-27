import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import type { PiSession } from "../types/lumina";
import { clearSavedPortfolioChecks } from "./portfolioChange.ts";

interface LuminaState {
  piSession: PiSession;
  setPiSession: (session: Partial<PiSession>) => void;
  clearPiSession: () => void;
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
      setPiSession: (patch) =>
        set((state) => ({
          piSession: { ...state.piSession, ...patch },
        })),
      clearPiSession: () => {
        // Sign-out removes every saved "since your last check" balance from this device.
        try {
          clearSavedPortfolioChecks(typeof window !== "undefined" ? window.localStorage : null);
        } catch {
          // Storage blocked; the session is still cleared.
        }
        set({ piSession: DEFAULT_SESSION });
      },
    }),
    {
      name: "lumina-state",
      storage: createJSONStorage(() => localStorage),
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
