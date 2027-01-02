import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { useLuminaStore } from "./store";
import { apiUrl } from "./api";
import { piInitOptions } from "./piSandbox";
import { isPiHostedEnvironment } from "./piHost";
import { safeErrorSummary } from "./safeErrorLog";
import { friendlySignInError, PI_BROWSER_GUIDANCE, PiSignInError } from "./piSignInErrors";

export { PI_BROWSER_GUIDANCE };

const PI_SCOPES: PiScope[] = ["username", "payments"];
/** Longest a sign-in may spin while Pi Browser is answering. */
export const PI_AUTH_TIMEOUT_MS = 9_000;
const PI_SDK_LOAD_TIMEOUT_MS = 8_000;
export const PI_AUTH_HINT_DELAY_MS = 3_000;
const PI_SDK_URL = "https://sdk.minepi.com/pi-sdk.js";

async function loginWithPiToken(accessToken: string) {
  const paths = ["/pi/auth/v1/login", "/v1/auth/pi"];
  for (const path of paths) {
    try {
      const res = await fetch(apiUrl(path), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accessToken }),
      });
      if (res.ok) return (await res.json()) as { jwt: string; uid: string; username: string };
    } catch {
    }
  }
  throw new PiSignInError("PI_LOGIN_FAILED");
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new PiSignInError("PI_AUTH_TIMEOUT")), ms);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        window.clearTimeout(timer);
        reject(error instanceof Error ? error : new PiSignInError("PI_AUTH_CANCELLED"));
      },
    );
  });
}

function loadPiSdk(): Promise<void> {
  if (window.Pi) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${PI_SDK_URL}"]`);
    // The classic SDK script in index.html has finished before this deferred module runs.
    // Only a dynamic script still marked loading can fire another load or error event.
    const pending = existing?.dataset.piSdkState === "loading" ? existing : null;
    if (!pending) existing?.remove();
    const script = pending ?? document.createElement("script");
    const timer = window.setTimeout(() => finish(), PI_SDK_LOAD_TIMEOUT_MS);

    function finish() {
      window.clearTimeout(timer);
      script.removeEventListener("load", finish);
      script.removeEventListener("error", finish);
      script.dataset.piSdkState = window.Pi ? "loaded" : "failed";
      if (window.Pi) resolve();
      else reject(new PiSignInError("PI_SDK_UNAVAILABLE"));
    }

    script.addEventListener("load", finish, { once: true });
    script.addEventListener("error", finish, { once: true });
    if (!pending) {
      script.src = PI_SDK_URL;
      script.async = true;
      script.dataset.piSdkState = "loading";
      document.head.appendChild(script);
    }
  });
}

let piReady: Promise<void> | null = null;

function ensurePiReady(): Promise<void> {
  if (!piReady) {
    piReady = (async () => {
      await loadPiSdk();
      if (!window.Pi) throw new PiSignInError("PI_SDK_UNAVAILABLE");
      // Pi Browser requires init to settle before authenticate.
      // sandbox: true only inside sandbox.minepi.com; otherwise omit the sandbox key.
      await Promise.resolve(window.Pi.init(piInitOptions()));
    })().catch((error: unknown) => {
      piReady = null;
      throw error;
    });
  }
  return piReady;
}

function onIncompletePaymentFound(_payment: PiPaymentDTO): void {
  // Incomplete payments stay with the Pioneer. PLU-Lumina never custodies or completes them.
}

// Messaging only. Host detection never decides whether Pi.authenticate is called.
let connectingAlert = false;
const alertListeners = new Set<() => void>();
function setConnectingAlert(next: boolean) {
  if (connectingAlert === next) return;
  connectingAlert = next;
  for (const listener of alertListeners) listener();
}
function subscribeAlert(listener: () => void) {
  alertListeners.add(listener);
  return () => {
    alertListeners.delete(listener);
  };
}
export function usePiConnectingAlert(): boolean {
  return useSyncExternalStore(subscribeAlert, () => connectingAlert, () => false);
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

      const knownHost = isPiHostedEnvironment();
      setConnectingAlert(!knownHost);
      const hintTimer = knownHost
        ? window.setTimeout(() => {
            if (attempt === attemptRef.current) setConnectingAlert(true);
          }, PI_AUTH_HINT_DELAY_MS)
        : null;
      let expired = false;
      let authResult: PiAuthResult;
      try {
        // Every attempt loads and initializes the SDK when needed, then asks Pi to authenticate.
        authResult = await withTimeout(
          (async () => {
            await ensurePiReady();
            if (expired || attempt !== attemptRef.current) throw new PiSignInError("PI_AUTH_CANCELLED");
            if (!window.Pi) throw new PiSignInError("PI_SDK_UNAVAILABLE");
            return window.Pi.authenticate(PI_SCOPES, onIncompletePaymentFound);
          })(),
          PI_AUTH_TIMEOUT_MS,
        );
      } finally {
        expired = true;
        if (hintTimer !== null) window.clearTimeout(hintTimer);
      }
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
      console.error("[Lumina] Pi authentication failed:", safeErrorSummary(err));
      if (attempt !== attemptRef.current) return;
      setPiSession({ status: "error", message: friendlySignInError(err), user: null, luminaJwt: null });
    }
  }, [setPiSession]);

  return { connectWallet };
}
