import { isPiSandbox } from "./piSandbox.ts";

/**
 * True when this page looks like it is hosted by the Pi Browser, the Pi sandbox,
 * or another Pi host (PiNet / piappengine). Used only to decide whether a sign-in
 * attempt can reach Pi. It never changes Pi.init options or sandbox detection.
 *
 * Signals: the Pi Browser user-agent token, the existing sandbox check, a Pi host
 * in the referrer or ancestor origins, or the PiNet host hint in the URL hash.
 */
export function isPiHostedEnvironment(): boolean {
  try {
    if (/PiBrowser|Pi Browser/i.test(navigator.userAgent || "")) return true;
    if (isPiSandbox()) return true;
    const piHost = /(^|\/\/|\.)(minepi\.com|pinet\.com|piappengine\.com)(\/|$|:)/i;
    if (piHost.test(document.referrer || "")) return true;
    const origins = Array.from(
      (window.location as unknown as { ancestorOrigins?: ArrayLike<string> }).ancestorOrigins ?? [],
    );
    if (origins.some((origin) => piHost.test(String(origin)))) return true;
    const behaviors = new URLSearchParams(window.location.hash.replace(/^#/, "")).get("behaviors");
    if (behaviors) {
      const parsed = JSON.parse(decodeURIComponent(behaviors)) as { platform?: { hostApp?: string } } | null;
      if (parsed?.platform?.hostApp === "pi-node") return true;
    }
    return false;
  } catch {
    return false;
  }
}
