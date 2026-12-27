// "Since your last check" for the PLU-Lumina portfolio.
// Stores only the previous total Pi and the time of that check on this device. No wallet addresses are stored.

export const LAST_CHECK_KEY = "plu-lumina-portfolio-last-check";

export type LastCheck = { totalPi: number; at: string };

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function parsePi(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim().replace(/,/g, "");
  if (!/^\d+(\.\d+)?$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

export function readLastCheck(storage: StorageLike | null | undefined): LastCheck | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(LAST_CHECK_KEY);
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

export function writeLastCheck(storage: StorageLike | null | undefined, totalPi: number, at: Date): boolean {
  if (!storage || !Number.isFinite(totalPi) || totalPi < 0) return false;
  try {
    storage.setItem(LAST_CHECK_KEY, JSON.stringify({ totalPi, at: at.toISOString() }));
    return true;
  } catch {
    return false;
  }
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
