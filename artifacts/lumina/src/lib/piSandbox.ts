/**
 * True only when this page is running inside sandbox.minepi.com.
 * Matches PegPay: ancestor origins, referrer, then hostname.
 */
export function isPiSandbox(): boolean {
  try {
    const origins = Array.from(
      (window.location as unknown as { ancestorOrigins?: ArrayLike<string> }).ancestorOrigins ?? [],
    );
    if (origins.some((origin) => String(origin).includes("sandbox.minepi.com"))) return true;
    if (document.referrer.includes("sandbox.minepi.com")) return true;
    return window.location.hostname === "sandbox.minepi.com";
  } catch {
    return false;
  }
}

export function piInitOptions(): { version: "2.0"; sandbox?: true } {
  return isPiSandbox() ? { version: "2.0", sandbox: true } : { version: "2.0" };
}
