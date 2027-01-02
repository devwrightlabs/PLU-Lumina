import { motion, AnimatePresence } from "framer-motion";
import { CheckCircle2, Loader2, AlertCircle } from "lucide-react";
import { usePiSDK } from "../lib/usePiSDK";
import { PI_BROWSER_ALERT_ID } from "./PiBrowserAlert";
import { useLuminaStore } from "../lib/store";

export function PiConnectButton({ placement = "header" }: { placement?: "header" | "thumb" }) {
  const { connectWallet } = usePiSDK();
  const { piSession } = useLuminaStore();
  const thumb = placement === "thumb";

  if (piSession.status === "connected") {
    return (
      <motion.div
        initial={{ opacity: 0, scale: 0.98 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.3 }}
        role="status"
        aria-label={`Signed in with Pi as ${piSession.user?.username}`}
        className={thumb
          ? "flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-[#8FA584]/30 bg-[#1C2416] px-4 text-[#D7E4D2]"
          : "flex min-h-11 min-w-0 items-center gap-2 rounded-2xl px-4 py-2"}
        style={thumb ? undefined : {
          background: "rgba(143,165,132,0.12)",
          border: "1px solid rgba(143,165,132,0.28)",
        }}
      >
        <span className="relative flex h-2 w-2 shrink-0">
          <span className="ripple-dot ripple-dot-green absolute inline-flex h-full w-full rounded-full bg-[#8FA584]" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-[#8FA584]" />
        </span>
        <CheckCircle2 className="h-4 w-4 text-[#8FA584]" />
        <span className="min-w-0 truncate font-mono text-xs font-semibold text-[#D7E4D2]">
          {piSession.user?.username ?? "Signed in"}
        </span>
      </motion.div>
    );
  }

  const isConnecting = piSession.status === "connecting";
  const isError = piSession.status === "error";
  const label = isConnecting ? "Signing in…" : isError ? "Retry sign-in" : "Sign in with Pi";

  return (
    <AnimatePresence mode="wait">
      <motion.button
        key="connect"
        type="button"
        onClick={isConnecting ? undefined : connectWallet}
        disabled={isConnecting}
        aria-label={isError ? "Retry sign-in" : "Sign in with Pi"}
        aria-describedby={isError ? PI_BROWSER_ALERT_ID : undefined}
        whileTap={isConnecting ? {} : { scale: 0.98 }}
        className={[
          "relative flex items-center justify-center gap-2 overflow-hidden whitespace-nowrap rounded-2xl font-semibold",
          thumb ? "sign-in-cta min-h-12 w-full px-4 text-base" : "min-h-12 px-4 text-sm",
          isConnecting ? "cursor-wait opacity-80" : "cursor-pointer",
          !thumb && !isConnecting && !isError ? "sign-in-cta" : "",
          isError && !thumb ? "border border-[#C4654A]/40 bg-[#C4654A]/10 text-[#F0C2B4]" : "",
          isConnecting && !thumb ? "border border-[#E2B15A]/30 bg-[#E2B15A]/10 text-[#E2B15A]" : "",
        ].join(" ")}
      >
        {isConnecting ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : isError ? (
          <AlertCircle className="h-4 w-4" />
        ) : null}
        <span>{label}</span>
      </motion.button>
    </AnimatePresence>
  );
}
