import { useLuminaStore } from "../lib/store";

/** Persistent header control. Shown only while signed in with Pi. */
export function SignOutButton() {
  const status = useLuminaStore((s) => s.piSession.status);
  const clearPiSession = useLuminaStore((s) => s.clearPiSession);
  if (status !== "connected") return null;
  return (
    <button
      type="button"
      data-sign-out
      onClick={() => clearPiSession()}
      className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center whitespace-nowrap rounded-2xl border border-[#E2B15A]/40 px-2 text-xs font-bold text-[#F6E7C8]"
    >
      Sign out
    </button>
  );
}
