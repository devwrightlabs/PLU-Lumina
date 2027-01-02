import { useCallback, useEffect, useRef } from "react";
import { useLuminaStore } from "./store";
import { apiUrl } from "./api";
import { piInitOptions } from "./piSandbox";
import { isPiHostedEnvironment } from "./piHost";

const PI_SCOPES: PiScope[] = ["username", "payments"];
/** Longest a sign-in may spin while Pi Browser is answering. */
export const PI_AUTH_TIMEOUT_MS = 9_000;
const PI_SDK_LOAD_TIMEOUT_MS = 8_000;

/** Shown when Sign in is tapped outside the Pi Browser, or when Pi never answers. */
export const PI_BROWSER_GUIDANCE =
  "Open PLU-Lumina in the Pi Browser, then tap Sign in with Pi. This app never asks for your passphrase.";

async function loginWithPiToken(accessToken: string) {
  const paths = ["/pi/auth/v1/login", "/v1/auth/pi"];
  let lastError = "Pi sign-in didn't finish. You can keep working as a guest and try again.";
  for (const path of paths) {
    try {
      const res = await fetch(apiUrl(path), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accessToken }),
      });
      if (res.ok) return (await res.json()) as { jwt: string; uid: string; username: string };
      lastError = "Pi sign-in didn't finish. You can keep working as a guest and try again.";
    } catch {
      lastError = "Pi sign-in didn't finish. You can keep working as a guest and try again.";
    }
  }
  throw new Error(lastError);
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        window.clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(message));
      },
    );
  });
}

function loadPiSdk(): Promise<void> {
  if (window.Pi) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const finish = () => (window.Pi ? resolve() : reject(new Error(PI_BROWSER_GUIDANCE)));
    const fail = () => reject(new Error(PI_BROWSER_GUIDANCE));
    const timer = window.setTimeout(fail, PI_SDK_LOAD_TIMEOUT_MS);
    const onLoad = () => {
      window.clearTimeout(timer);
      finish();
    };
    const onError = () => {
      window.clearTimeout(timer);
      fail();
    };
    const existing = document.querySelector('script[src="https://sdk.minepi.com/pi-sdk.js"]');
    if (existing) {
      existing.addEventListener("load", onLoad, { once: true });
      existing.addEventListener("error", onError, { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = "https://sdk.minepi.com/pi-sdk.js";
    script.async = true;
    script.onload = onLoad;
    script.onerror = onError;
    document.head.appendChild(script);
  });
}

let piReady: Promise<void> | null = null;
let piInitFailed = false;

function ensurePiReady(): Promise<void> {
  if (!piReady) {
    piReady = (async () => {
      await loadPiSdk();
      if (!window.Pi) throw new Error(PI_BROWSER_GUIDANCE);
      // Pi Browser requires init to settle before authenticate.
      // sandbox: true only inside sandbox.minepi.com; otherwise omit the sandbox key.
      await Promise.resolve(window.Pi.init(piInitOptions()));
      piInitFailed = false;
    })().catch((error: unknown) => {
      piReady = null;
      piInitFailed = true;
      throw error;
    });
  }
  return piReady;
}

function onIncompletePaymentFound(_payment: PiPaymentDTO): void {
  // Incomplete payments stay with the Pioneer. PLU-Lumina never custodies or completes them.
}

function friendlySignInError(error: unknown): string {
  const message = error instanceof Error ? error.message.trim() : "";
  if (!message) return PI_BROWSER_GUIDANCE;
  if (/passphrase|Pi Browser|didn't finish|sign-in|timed out|timeout/i.test(message)) return message;
  return PI_BROWSER_GUIDANCE;
}

export function usePiSDK() {
  const { setPiSession } = useLuminaStore();
  const attemptRef = useRef(0);

  useEffect(() => {
    void ensurePiReady().catch(() => {
      // The sign-in button reports guidance if the Pi Browser never answers.
    });
  }, []);

  const connectWallet = useCallback(async (): Promise<void> => {
    const attempt = ++attemptRef.current;
    setPiSession({ status: "connecting", message: null });
    try {
      const sandboxAllowed = import.meta.env.VITE_PI_AUTH_SANDBOX === "true";
      if (sandboxAllowed && !window.Pi) {
        const session = await loginWithPiToken("sandbox:local-pioneer:pioneer");
        if (attempt !== attemptRef.current) return;
        setPiSession({
          status: "connected",
          message: null,
          user: { uid: session.uid, username: session.username, walletAddress: null },
          luminaJwt: session.jwt,
        });
        return;
      }

      // Outside the Pi Browser, the Pi sandbox, or another Pi host, Pi.authenticate
      // never answers. Say so right away instead of spinning until the timeout.
      if (!isPiHostedEnvironment() || !window.Pi || piInitFailed) {
        throw new Error(PI_BROWSER_GUIDANCE);
      }

      const authResult = await withTimeout(
        (async () => {
          await ensurePiReady();
          return window.Pi.authenticate(PI_SCOPES, onIncompletePaymentFound);
        })(),
        PI_AUTH_TIMEOUT_MS,
        PI_BROWSER_GUIDANCE,
      );
      if (attempt !== attemptRef.current) return;
      const session = await loginWithPiToken(authResult.accessToken);
      if (attempt !== attemptRef.current) return;
      setPiSession({
        status: "connected",
        message: null,
        user: {
          uid: session.uid,
          username: session.username,
          walletAddress: authResult.user.wallet_address ?? null,
        },
        luminaJwt: session.jwt,
      });
    } catch (err) {
      console.error("[Lumina] Pi authentication failed:", err);
      if (attempt !== attemptRef.current) return;
      setPiSession({ status: "error", message: friendlySignInError(err), user: null, luminaJwt: null });
    }
  }, [setPiSession]);

  return { connectWallet };
}
