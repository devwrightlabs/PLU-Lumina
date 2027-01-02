import { useEffect } from "react";
import { useLuminaStore } from "../lib/store";
import { installSessionSync } from "../lib/sessionSync";
import { portfolioLoadGate } from "../lib/portfolioChange";

export function StoreHydrator(): null {
  useEffect(() => {
    try {
      void Promise.resolve(useLuminaStore.persist?.rehydrate()).catch((error) => {
        console.warn("Could not restore saved session; continuing with in-memory state.", error);
      });
    } catch (error) {
      console.warn("Could not restore saved session; continuing with in-memory state.", error);
    }
    // Follow sign-out and Clear saved checks done in other tabs of this browser.
    return installSessionSync({
      isSignedIn: () => useLuminaStore.getState().piSession.status === "connected",
      onRemoteSignOut: () => useLuminaStore.getState().applyRemoteSignOut(),
      onRemoteClear: () => {
        // Any portfolio response still on its way in this tab belongs to the cleared checks.
        portfolioLoadGate.invalidate();
        window.dispatchEvent(new Event("lumina-saved-checks-cleared"));
      },
    });
  }, []);

  return null;
}
