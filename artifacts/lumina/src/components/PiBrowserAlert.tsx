import { PI_BROWSER_GUIDANCE, usePiConnectingAlert } from "../lib/usePiSDK";
import { safeSignInDetail } from "../lib/piSignInErrors";

import { useLuminaStore } from "../lib/store";

export const PI_BROWSER_ALERT_ID = "pi-browser-alert";

/**
 * One shared sign-in message for every route, rendered directly under the sticky header.
 * It appears after a sign-in attempt starts outside a recognized Pi host, after a short
 * wait inside one, or when the attempt fails. It disappears once the user is signed in.
 */
export function PiBrowserAlert() {
  const status = useLuminaStore((s) => s.piSession.status);
  const message = useLuminaStore((s) => s.piSession.message);
  const connectingAlert = usePiConnectingAlert();
  const connecting = status === "connecting" && connectingAlert;
  if (status !== "error" && !connecting) return null;
  const detail = status === "error" ? safeSignInDetail(message) : null;
  return (
    <div className="relative z-40 mx-auto w-full max-w-5xl px-4 pt-3 pb-3">
      <div
        id={PI_BROWSER_ALERT_ID}
        role="alert"
        data-pi-browser-alert
        className="rounded-2xl border border-[#C4654A]/50 bg-[#3A241C] px-4 py-3 text-sm leading-6 text-[#F6E7C8]"
      >
        <p className="font-semibold text-[#F6E7C8]">{connecting ? "Open in Pi Browser to sign in" : "Open in Pi Browser"}</p>
        {detail && <p className="mt-1">{detail}</p>}
        <p className="mt-1">{PI_BROWSER_GUIDANCE}</p>
        <p className="mt-1 text-[#F3EDE1]/85">
          Don&apos;t have it yet? Install the Pi Browser from your phone&apos;s app store, then open PLU-Lumina from the Pi Browser&apos;s app list.
        </p>
      </div>
    </div>
  );
}
