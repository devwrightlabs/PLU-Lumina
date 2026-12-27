// "Since your last check" for the PLU-Lumina portfolio.
// Stores only the previous total Pi and the time of that check on this device, keyed by a hash of the
// signed-in Pi user and the sorted wallet set. No wallet addresses, user ids, or seeds are stored.

/** Legacy device-wide key. It mixed every wallet set and every person on the device, so it is removed and never read. */
export const LEGACY_LAST_CHECK_KEY = "plu-lumina-portfolio-last-check";
/** Saved checks live under this prefix plus a SHA-256 hash of the signed-in Pi user and the sorted wallet set. */
export const LAST_CHECK_PREFIX = "plu-lumina-portfolio-last-check:";
/** Identity used when nobody is signed in with Pi. */
export const ANONYMOUS_CHECK_USER = "anonymous";

export type LastCheck = { totalPi: number; at: string };

type StorageLike = Pick<Storage, "getItem" | "setItem"> & Partial<Pick<Storage, "removeItem" | "key" | "length">>;

export function parsePi(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim().replace(/,/g, "");
  if (!/^\d+(\.\d+)?$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/** Sorted, de-duplicated wallet set, so the same wallets in any order give the same key. */
export function normalizeWalletSet(addresses: readonly unknown[] | null | undefined): string[] {
  const list = Array.isArray(addresses) ? addresses : [];
  const cleaned = list
    .filter((a): a is string => typeof a === "string")
    .map((a) => a.trim().toUpperCase())
    .filter((a) => a.length > 0);
  return [...new Set(cleaned)].sort();
}

/** Stable id for the signed-in Pi user, or the anonymous id. */
export function checkUserId(user: { uid?: string | null; username?: string | null } | null | undefined, connected: boolean): string {
  if (!connected || !user) return ANONYMOUS_CHECK_USER;
  const uid = typeof user.uid === "string" ? user.uid.trim() : "";
  if (uid) return "uid:" + uid;
  const username = typeof user.username === "string" ? user.username.trim() : "";
  if (username) return "name:" + username;
  return ANONYMOUS_CHECK_USER;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Storage key for one signed-in user and one wallet set. Only the hash is stored in the key name;
 * raw wallet addresses and the user id are never written to storage by this module.
 * Returns null when no hash can be made, so callers never fall back to a shared key.
 */
export async function lastCheckKey(addresses: readonly unknown[] | null | undefined, userId: string): Promise<string | null> {
  const wallets = normalizeWalletSet(addresses);
  if (wallets.length === 0) return null;
  try {
    const hash = await sha256Hex(JSON.stringify({ u: userId || ANONYMOUS_CHECK_USER, w: wallets }));
    return LAST_CHECK_PREFIX + hash;
  } catch {
    return null;
  }
}

function removeKey(storage: StorageLike, key: string): void {
  try {
    storage.removeItem?.(key);
  } catch {
    // Storage blocked; nothing else to do.
  }
}

/** Deletes the old device-wide record, which may hold a balance from another wallet set or person. */
export function removeLegacyLastCheck(storage: StorageLike | null | undefined): void {
  if (!storage) return;
  removeKey(storage, LEGACY_LAST_CHECK_KEY);
}

function listKeys(storage: StorageLike): string[] {
  const keys: string[] = [];
  try {
    if (typeof storage.length === "number" && typeof storage.key === "function") {
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (typeof k === "string") keys.push(k);
      }
    }
  } catch {
    // Ignore unreadable storage.
  }
  return keys;
}

/** Sign-out: removes every saved portfolio check on this device, including the legacy device-wide one. */
export function clearSavedPortfolioChecks(storage: StorageLike | null | undefined): void {
  if (!storage) return;
  removeLegacyLastCheck(storage);
  for (const key of listKeys(storage)) {
    if (key.startsWith(LAST_CHECK_PREFIX)) removeKey(storage, key);
  }
}

function isScopedKey(key: string | null | undefined): key is string {
  return typeof key === "string" && key.startsWith(LAST_CHECK_PREFIX) && key.length > LAST_CHECK_PREFIX.length;
}

export function readLastCheck(storage: StorageLike | null | undefined, key: string | null | undefined): LastCheck | null {
  if (!storage) return null;
  removeLegacyLastCheck(storage);
  if (!isScopedKey(key)) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LastCheck> | null;
    if (!parsed || typeof parsed !== "object") return null;
    const total = typeof parsed.totalPi === "number" && Number.isFinite(parsed.totalPi) && parsed.totalPi >= 0 ? parsed.totalPi : null;
    const at = typeof parsed.at === "string" && Number.isFinite(Date.parse(parsed.at)) ? parsed.at : null;
    if (total === null || at === null) return null;
    return { totalPi: total, at };
  } catch {
    return null;
  }
}

export function writeLastCheck(storage: StorageLike | null | undefined, key: string | null | undefined, totalPi: number, at: Date): boolean {
  if (!storage) return false;
  removeLegacyLastCheck(storage);
  if (!isScopedKey(key) || !Number.isFinite(totalPi) || totalPi < 0) return false;
  try {
    storage.setItem(key, JSON.stringify({ totalPi, at: at.toISOString() }));
    return true;
  } catch {
    return false;
  }
}

export type PortfolioLoadResult = {
  totalPi?: unknown;
  wallets?: { address?: unknown; balance?: unknown; unreachable?: unknown }[] | null;
} | null | undefined;

/**
 * True only when every requested wallet came back with a usable balance.
 * A wallet marked unreachable is reported as 0 Pi, so its total is partial and must not replace the saved check.
 */
export function isCompletePortfolioLoad(requested: readonly unknown[] | null | undefined, result: PortfolioLoadResult): boolean {
  if (!result || typeof result !== "object") return false;
  if (parsePi(result.totalPi as string | number | null | undefined) === null) return false;
  if (!Array.isArray(result.wallets)) return false;
  const want = normalizeWalletSet(requested);
  if (want.length === 0) return false;
  for (const wallet of result.wallets) {
    if (!wallet || typeof wallet !== "object") return false;
    if (wallet.unreachable === true) return false;
    if (parsePi(wallet.balance as string | number | null | undefined) === null) return false;
  }
  const got = normalizeWalletSet(result.wallets.map((w) => w.address));
  return got.length === want.length && want.every((a, i) => a === got[i]);
}

/**
 * Records one portfolio load for the current user and wallet set.
 * Partial or failed loads leave the saved check untouched and show no change line.
 */
export async function recordPortfolioCheck(
  storage: StorageLike | null | undefined,
  input: {
    requested: readonly unknown[];
    userId: string;
    result: PortfolioLoadResult;
    failed?: boolean;
    at: Date;
    /** When this returns false, the load is stale (a newer load, a clear, or sign-out) and must not write. */
    stillCurrent?: () => boolean;
  },
): Promise<string | null> {
  if (!storage) return null;
  removeLegacyLastCheck(storage);
  if (input.stillCurrent && !input.stillCurrent()) return null;
  if (input.failed || !isCompletePortfolioLoad(input.requested, input.result)) return null;
  const key = await lastCheckKey(input.requested, input.userId);
  if (!key) return null;
  if (input.stillCurrent && !input.stillCurrent()) return null;
  const total = parsePi((input.result as { totalPi?: string | number }).totalPi);
  if (total === null) return null;
  const note = describePortfolioChange(readLastCheck(storage, key), total);
  writeLastCheck(storage, key, total, input.at);
  return note;
}

function fmt(n: number): string {
  return (Math.round(Math.abs(n) * 1e7) / 1e7).toLocaleString("en-US", { maximumFractionDigits: 7 });
}

/** Plain-language change line, Pi only. Returns null when there is no usable previous check. */
export function describePortfolioChange(previous: LastCheck | null, currentTotal: string | number): string | null {
  const current = parsePi(currentTotal);
  if (!previous || current === null) return null;
  const when = new Date(previous.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const diff = Math.round((current - previous.totalPi) * 1e7) / 1e7;
  if (diff === 0) return "No change since your last check on " + when + ".";
  const direction = diff > 0 ? "Up " : "Down ";
  return direction + fmt(diff) + " Pi since your last check on " + when + " (was " + fmt(previous.totalPi) + " Pi).";
}

/** Pi price trend as percent change from the first point, so the chart never shows a dollar value. */
export function priceTrendPercent(series: { t: string; usd: number }[]): { t: string; changePct: number }[] {
  const points = Array.isArray(series) ? series.filter((p) => p && Number.isFinite(p.usd)) : [];
  const base = points.find((p) => p.usd > 0)?.usd;
  if (!base) return [];
  return points.map((p) => ({ t: p.t, changePct: Math.round(((p.usd - base) / base) * 1000) / 10 }));
}

export type PortfolioLoadGate = {
  /** Starts a load and returns its id. Any earlier load becomes stale. */
  begin: () => number;
  /** True only for the most recently started load, and only until it is invalidated. */
  isCurrent: (id: number) => boolean;
  /** Makes every load started so far stale, for example after clearing saved checks or signing out. */
  invalidate: () => void;
};

/** Tracks which portfolio response is allowed to update the screen and the saved check. */
export function createPortfolioLoadGate(): PortfolioLoadGate {
  let latest = 0;
  let active = 0;
  return {
    begin() {
      latest += 1;
      active = latest;
      return latest;
    },
    isCurrent(id: number) {
      return id === active && id !== 0;
    },
    invalidate() {
      latest += 1;
      active = 0;
    },
  };
}

/**
 * One load gate shared by the whole app, not by a single Portfolio visit.
 * Leaving Portfolio unmounts the page, so a gate kept inside the page could not be
 * invalidated by sign-out or Clear saved checks. A module-level gate survives navigation,
 * so a response that arrives after sign-out or a clear can never write a saved check back.
 */
export const portfolioLoadGate: PortfolioLoadGate = createPortfolioLoadGate();
