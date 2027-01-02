import { useEffect, useState } from "react";
import { LOCAL_ONLY_SIGN_OUT_EVENT, PENDING_SIGN_OUT_CLEARED_EVENT } from "../lib/pendingSignOut";

export const LOCAL_ONLY_SIGN_OUT_MESSAGE =
  "Signed out here. Other open tabs may still be signed in until storage is available.";

/** Shown only when a sign-out could not be saved to storage and could not be broadcast to other tabs. */
export function SignOutNotice() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const show = () => setVisible(true);
    const hide = () => setVisible(false);
    window.addEventListener(LOCAL_ONLY_SIGN_OUT_EVENT, show);
    window.addEventListener(PENDING_SIGN_OUT_CLEARED_EVENT, hide);
    return () => {
      window.removeEventListener(LOCAL_ONLY_SIGN_OUT_EVENT, show);
      window.removeEventListener(PENDING_SIGN_OUT_CLEARED_EVENT, hide);
    };
  }, []);
  if (!visible) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      data-signout-local-only
      className="home-toast relative z-10 mx-auto mb-4 mt-4 w-[min(100%-32px,398px)] min-w-0 rounded-2xl border border-[#8FA584]/40 bg-[#243226] px-4 py-4 text-sm leading-6 text-[#E7F2E3] shadow-lg [overflow-wrap:anywhere]"
    >
      {LOCAL_ONLY_SIGN_OUT_MESSAGE}
    </div>
  );
}
