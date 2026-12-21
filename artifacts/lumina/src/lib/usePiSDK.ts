import { useCallback, useEffect, useRef } from "react";
import { useLuminaStore } from "./store";
import { apiUrl } from "./api";

const PI_SDK_VERSION = "2.0";
const PI_SCOPES: PiScope[] = ["username", "payments", "wallet_address"];

async function loginWithPiToken(accessToken: string) {
  const paths = ["/pi/auth/v1/login", "/v1/auth/pi"];
  let lastError = "Pi sign-in didn't finish.";
  for (const path of paths) {
    try {
      const res = await fetch(apiUrl(path), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accessToken }),
      });
      if (res.ok) return (await res.json()) as { jwt: string; uid: string; username: string };
      lastError = `Pi sign-in didn't finish. You can keep working as a guest and try again.`;
    } catch {
      lastError = "Pi sign-in didn't finish. You can keep working as a guest and try again.";
    }
  }
  throw new Error(lastError);
}

export function usePiSDK() {
  const { setPiSession } = useLuminaStore();
  const initialised = useRef(false);

  useEffect(() => {
    if (initialised.current) return;
    const start = () => {
      if (!window.Pi) return;
      window.Pi.init({ version: PI_SDK_VERSION });
      initialised.current = true;
    };
    if (window.Pi) {
      start();
      return;
    }
    const existing = document.querySelector('script[src="https://sdk.minepi.com/pi-sdk.js"]');
    if (existing) {
      existing.addEventListener("load", start);
      return;
    }
    const script = document.createElement("script");
    script.src = "https://sdk.minepi.com/pi-sdk.js";
    script.async = true;
    script.onload = start;
    document.head.appendChild(script);
  }, []);

  const connectWallet = useCallback(async (): Promise<void> => {
    setPiSession({ status: "connecting" });
    try {
      if (window.Pi) {
        const authResult = await window.Pi.authenticate(PI_SCOPES, () => undefined);
        const session = await loginWithPiToken(authResult.accessToken);
        setPiSession({
          status: "connected",
          user: {
            uid: session.uid,
            username: session.username,
            walletAddress: authResult.user.wallet_address ?? null,
          },
          luminaJwt: session.jwt,
        });
        return;
      }

      const sandboxAllowed = import.meta.env.DEV || import.meta.env.VITE_PI_AUTH_SANDBOX === "true";
      if (!sandboxAllowed) {
        throw new Error("Open PLU-Lumina in the Pi Browser to sign in with Pi.");
      }
      const session = await loginWithPiToken("sandbox:local-pioneer:pioneer");
      setPiSession({
        status: "connected",
        user: { uid: session.uid, username: session.username, walletAddress: null },
        luminaJwt: session.jwt,
      });
    } catch (err) {
      console.error("[Lumina] Pi authentication failed:", err);
      setPiSession({ status: "error" });
    }
  }, [setPiSession]);

  return { connectWallet };
}
