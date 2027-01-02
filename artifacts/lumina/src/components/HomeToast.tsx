import { useLayoutEffect, useRef, useState } from "react";

/** Inline home notification. It stays in normal flow, so it pushes content down instead of covering it. */
export function HomeToast({ text, connected, onDismiss }: { text: string; connected: boolean; onDismiss: () => void }) {
  const slot = useRef<HTMLDivElement>(null);
  const [displayed, setDisplayed] = useState(connected ? text : "");

  useLayoutEffect(() => {
    if (!connected) {
      setDisplayed("");
      return;
    }
    if (text) {
      setDisplayed(text);
      return;
    }
    const el = slot.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches || typeof el.animate !== "function") {
      setDisplayed("");
      return;
    }
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const animation = el.animate(
      [
        { height: el.getBoundingClientRect().height + "px", opacity: 1 },
        { height: "0px", opacity: 0 },
      ],
      { duration: 200, easing: "ease-in-out", fill: "forwards" },
    );
    let cancelled = false;
    const finish = () => {
      if (!cancelled) setDisplayed("");
    };
    const onPreference = () => {
      if (reduced.matches) {
        animation.cancel();
        finish();
      }
    };
    animation.onfinish = finish;
    reduced.addEventListener("change", onPreference);
    return () => {
      cancelled = true;
      reduced.removeEventListener("change", onPreference);
      animation.cancel();
    };
  }, [text, connected]);

  // Sign-out removes the previous user's name in the same render.
  if (!connected) return null;
  const closing = !text;
  const reduced = closing && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const visible = text || (reduced ? "" : displayed);
  if (!visible) return null;

  return (
    <div ref={slot} className={"home-toast-slot flow-root relative z-10 w-full min-w-0" + (closing ? " overflow-hidden" : "")}>
      <div
        role="status"
        data-state="success"
        onClick={onDismiss}
        className="home-toast relative mb-4 w-full min-w-0 cursor-pointer rounded-2xl border border-[#8FA584]/40 bg-[#243226] px-4 py-4 text-sm leading-6 text-[#E7F2E3] shadow-lg [overflow-wrap:anywhere]"
      >
        {visible}
      </div>
    </div>
  );
}
