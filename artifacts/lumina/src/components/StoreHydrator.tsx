import { useEffect } from "react";
import { useLuminaStore } from "../lib/store";
import { installSessionSync } from "../lib/sessionSync";
import { portfolioLoadGate } from "../lib/portfolioChange";
import {
  broadcastSignsOutSession,
  flushPendingSignOut,
  installPendingSignOutFlush,
  onBroadcastSignOut,
} from "../lib/pendingSignOut";
import { logSafeError } from "../lib/safeErrorLog";

export function StoreHydrator(): null {
  useEffect(() => {
    // A sign-out this tab could not save earlier must reach real storage before the saved session is read.
    try {
      flushPendingSignOut();
    } catch {
      // Keep going; the retry listeners below try again.
    }
    installPendingSignOutFlush();
    try {
      void Promise.resolve(useLuminaStore.persist?.rehydrate()).catch((error) => {
        logSafeError(error);
      });
    } catch (error) {
      logSafeError(error);
    }
    // Follow sign-out and Clear saved checks done in other tabs of this browser.
    const handlers = {
      isSignedIn: () => useLuminaStore.getState().piSession.status === "connected",
      onRemoteSignOut: () => useLuminaStore.getState().applyRemoteSignOut(),
      onRemoteClear: () => {
        // Any portfolio response still on its way in this tab belongs to the cleared checks.
        portfolioLoadGate.invalidate();
        window.dispatchEvent(new Event("lumina-saved-checks-cleared"));
      },
    };
    const stopSync = installSessionSync(handlers);
    // Other tabs also hear a sign-out broadcast, which works even when storage events do not.
    const stopBroadcast = onBroadcastSignOut((signedOut) => {
      // Clear this tab the same way the storage-event path does, unless it holds a different session.
      if (!broadcastSignsOutSession(useLuminaStore.getState().piSession, signedOut)) return;
      handlers.onRemoteSignOut();
      handlers.onRemoteClear();
    });
    return () => {
      stopSync();
      stopBroadcast();
    };
  }, []);

  return null;
}
