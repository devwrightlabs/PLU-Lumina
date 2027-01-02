import React, { createContext, useCallback, useContext, useState } from "react";

import type { PiSession } from "@/types/lumina";

const DEFAULT_SESSION: PiSession = {
  status: "idle",
  user: null,
  luminaJwt: null,
};

interface LuminaContextValue {
  piSession: PiSession;
  setPiSession: (patch: Partial<PiSession>) => void;
  clearPiSession: () => void;
  isHydrated: boolean;
}

const LuminaContext = createContext<LuminaContextValue | null>(null);

export function LuminaProvider({ children }: { children: React.ReactNode }) {
  const [piSession, setPiSessionState] = useState<PiSession>(DEFAULT_SESSION);
  const [isHydrated] = useState(true);

  const setPiSession = useCallback((_patch: Partial<PiSession>) => {
    // No mobile sign-in until the app supports a server-verified Pi access token.
    setPiSessionState(DEFAULT_SESSION);
  }, []);

  const clearPiSession = useCallback(() => {
    setPiSessionState(DEFAULT_SESSION);
  }, []);

  return (
    <LuminaContext.Provider
      value={{
        piSession,
        setPiSession,
        clearPiSession,
        isHydrated,
      }}
    >
      {children}
    </LuminaContext.Provider>
  );
}

export function useLumina(): LuminaContextValue {
  const ctx = useContext(LuminaContext);
  if (!ctx) throw new Error("useLumina must be used inside LuminaProvider");
  return ctx;
}
