import { PI_BROWSER_GUIDANCE } from "../lib/usePiSDK";
import { useLuminaStore } from "../lib/store";

/**
 * One shared sign-in fallback for every route, rendered directly under the sticky header.
 * It appears only after a sign-in attempt fails (for example outside the Pi Browser),
 * and disappears again while a retry is running or once the user is signed in.
 */
export function PiBrowserAlert() {
  const status = useLuminaStore((s) => s.piSession.status);
  const message = useLuminaStore((s) => s.piSession.message);
  if (status !== "error") return null;
  const detail = message && message !== PI_BROWSER_GUIDANCE ? message : null;
  return (
    <div className="relative z-40 mx-auto w-full max-w-5xl px-4 pt-3">
      <div
        role="alert"
        data-pi-browser-alert
        className="rounded-2xl border border-[#C4654A]/50 bg-[#3A241C] px-4 py-3 text-sm leading-6 text-[#F6E7C8]"
      >
        <p className="font-semibold text-[#F6E7C8]">Open in Pi Browser</p>
        {detail && <p className="mt-1">{detail}</p>}
        <p className="mt-1">{PI_BROWSER_GUIDANCE}</p>
        <p className="mt-1 text-[#F3EDE1]/85">
          Don&apos;t have it yet? Install the Pi Browser from your phone&apos;s app store, then open PLU-Lumina from the Pi Browser&apos;s app list.
        </p>
      </div>
    </div>
  );
}
