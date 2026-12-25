// Public PegPay SDK / API client for PLU-Lumina Express API (exact parity with Cloudflare Worker).
// Calls GET /v1/dashboard/price (public, no secret required) and optionally
// POST /v1/quotes (when PEGPAY_API_KEY is configured) for server-side rate locks.

export const DEFAULT_PEGPAY_API_URL = "https://pi-gateway-app.pages.dev";
export const DEFAULT_FALLBACK_PI_USD_RATE = 0.5;
const PEGPAY_TIMEOUT_MS = 4500;
const LAST_KNOWN_TTL_MS = 15 * 60 * 1000;

export type PegPayRateSource = "pegpay" | "fallback";

export interface PegPayQuote {
  piUsdRate: number;
  rateSource: PegPayRateSource;
  upstreamSource: string;
  quotedAt: string;
  expiresAt: string;
  quoteId: string | null;
  isLive: boolean;
}

export interface PegPayRateLock {
  piAmount: number;
  pricePi: string;
  piUsdRate: number;
  rateSource: PegPayRateSource;
  quoteId: string | null;
  expiresAt: string;
  buffer: number;
}

export interface LuminaPlanSpec {
  id: "free" | "pro_monthly" | "studio_pack";
  name: string;
  usdCents: number;
  priceUsd: number;
  cadence: "free" | "monthly" | "one_time";
  tagline: string;
  features: string[];
  refundPolicy: string;
}

export interface QuotedLuminaPlan {
  id: "free" | "pro_monthly" | "studio_pack";
  name: string;
  pricePi: string;
  piAmount: number;
  displayPricePi: string;
  cadence: "free" | "monthly" | "one_time";
  tagline: string;
  features: string[];
  refundPolicy: string;
  rateSource: PegPayRateSource;
  quoteId: string | null;
  expiresAt: string;
}

const lastKnownRates = new Map<string, { rate: number; savedAt: number }>();

export function resetPegPayRateCache(): void {
  lastKnownRates.clear();
}

function decimalToScaled(value: number | string, scale: number): bigint {
  let s = typeof value === "number" ? String(value) : String(value).trim();
  if (/e/i.test(s)) s = Number(value).toFixed(scale + 6);
  let neg = false;
  if (s.startsWith("-")) {
    neg = true;
    s = s.slice(1);
  }
  if (!/^\d*(\.\d*)?$/.test(s) || s === "" || s === ".") {
    throw new RangeError("Invalid decimal: " + value);
  }
  const parts = s.split(".");
  const w = parts[0] ?? "";
  const f = parts[1] ?? "";
  const frac = (f + "0".repeat(scale)).slice(0, scale);
  let n = BigInt(w || "0") * 10n ** BigInt(scale) + BigInt(frac || "0");
  if (f.length > scale && Number(f[scale]) >= 5) n += 1n;
  return neg ? -n : n;
}

function ceilDivBig(a: bigint, b: bigint): bigint {
  return (a + b - 1n) / b;
}

function scaledToNumber(n: bigint, scale: number): number {
  const neg = n < 0n;
  const a = neg ? -n : n;
  const base = 10n ** BigInt(scale);
  const v = Number(a / base) + Number(a % base) / Number(base);
  return neg ? -v : v;
}

export function formatPi2(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "0.00";
  return (Math.round(n * 100) / 100).toFixed(2);
}

export function quoteUsdInPi(
  usdAmount: number,
  piUsdRate: number,
  buffer = 0,
): { piAmount: number; pricePi: string; stroops: string } {
  const cents = decimalToScaled(usdAmount, 2);
  const rate = decimalToScaled(piUsdRate, 12);
  const buf = decimalToScaled(buffer, 6);
  if (rate <= 0n) throw new RangeError("piUsdRate must be positive");
  const numerator = cents * (1_000_000n + buf) * 1_000_000_000_000n;
  const denominator = 100n * rate;
  const microPi = ceilDivBig(numerator, denominator);
  const piAmount = scaledToNumber(microPi, 6);
  return { piAmount, pricePi: formatPi2(piAmount), stroops: (microPi * 10n).toString() };
}

export function getPegPayConfig(): { baseUrl: string; apiKey: string } {
  const rawUrl = (process.env["PEGPAY_API_URL"] ?? "").trim();
  const baseUrl = (rawUrl || DEFAULT_PEGPAY_API_URL).replace(/\/+$/, "");
  const apiKey = (process.env["PEGPAY_API_KEY"] ?? "").trim();
  return { baseUrl, apiKey };
}

function getFallbackRate(baseUrl: string): number {
  const cached = lastKnownRates.get(baseUrl);
  if (cached && Date.now() - cached.savedAt <= LAST_KNOWN_TTL_MS && cached.rate > 0) {
    return cached.rate;
  }
  return DEFAULT_FALLBACK_PI_USD_RATE;
}

export async function fetchPegPayQuote(): Promise<PegPayQuote> {
  const { baseUrl, apiKey } = getPegPayConfig();
  const headers: Record<string, string> = { Accept: "application/json" };
  if (apiKey) headers["Authorization"] = `Bearer ${apiKey}`;

  try {
    const res = await fetch(`${baseUrl}/v1/dashboard/price`, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(PEGPAY_TIMEOUT_MS),
    });
    if (res.ok) {
      const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      const rawRate = data && typeof data === "object" ? (data["piUsdRate"] ?? data["priceUsd"]) : null;
      const piUsdRate = typeof rawRate === "number" ? rawRate : Number(rawRate);
      if (Number.isFinite(piUsdRate) && piUsdRate > 0) {
        lastKnownRates.set(baseUrl, { rate: piUsdRate, savedAt: Date.now() });
        const fetchedAt =
          typeof data?.["fetchedAt"] === "number" && Number.isFinite(data["fetchedAt"])
            ? new Date(data["fetchedAt"]).toISOString()
            : new Date().toISOString();
        return {
          piUsdRate,
          rateSource: "pegpay",
          upstreamSource:
            typeof data?.["source"] === "string" && data["source"] ? data["source"] : "pegpay",
          quotedAt: fetchedAt,
          expiresAt: new Date(Date.now() + 90_000).toISOString(),
          quoteId: null,
          isLive: Boolean(data?.["isLive"] ?? true),
        };
      }
    }
  } catch {
    // Fall through to graceful fallback rate.
  }

  return {
    piUsdRate: getFallbackRate(baseUrl),
    rateSource: "fallback",
    upstreamSource: "fallback",
    quotedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 90_000).toISOString(),
    quoteId: null,
    isLive: false,
  };
}

export async function createPegPayRateLock(usdAmount: number): Promise<PegPayRateLock> {
  const { baseUrl, apiKey } = getPegPayConfig();
  if (apiKey) {
    try {
      const res = await fetch(`${baseUrl}/v1/quotes`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({ usdAmount }),
        signal: AbortSignal.timeout(PEGPAY_TIMEOUT_MS),
      });
      if (res.ok) {
        const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        const piAmount = Number(data?.["piAmount"]);
        const piUsdRate = Number(data?.["piUsdRate"]);
        if (Number.isFinite(piAmount) && piAmount > 0 && Number.isFinite(piUsdRate) && piUsdRate > 0) {
          lastKnownRates.set(baseUrl, { rate: piUsdRate, savedAt: Date.now() });
          const expiresAt =
            typeof data?.["expiresAt"] === "number" && Number.isFinite(data["expiresAt"])
              ? new Date(data["expiresAt"]).toISOString()
              : typeof data?.["expiresAt"] === "string"
                ? data["expiresAt"]
                : new Date(Date.now() + 90_000).toISOString();
          return {
            piAmount,
            pricePi: formatPi2(piAmount),
            piUsdRate,
            rateSource: "pegpay",
            quoteId: typeof data?.["quoteId"] === "string" ? data["quoteId"] : null,
            expiresAt,
            buffer: typeof data?.["buffer"] === "number" ? data["buffer"] : 0.02,
          };
        }
      }
    } catch {
      // Fall back to public rate quote below.
    }
  }

  const quote = await fetchPegPayQuote();
  const quoted = quoteUsdInPi(usdAmount, quote.piUsdRate, 0);
  return {
    piAmount: quoted.piAmount,
    pricePi: quoted.pricePi,
    piUsdRate: quote.piUsdRate,
    rateSource: quote.rateSource,
    quoteId: quote.quoteId,
    expiresAt: quote.expiresAt,
    buffer: 0,
  };
}

export function buildQuotedPlans(planSpecs: readonly LuminaPlanSpec[], quote: PegPayQuote): QuotedLuminaPlan[] {
  return planSpecs.map((spec) => {
    if (spec.cadence === "free" || spec.priceUsd <= 0) {
      return {
        id: spec.id,
        name: spec.name,
        pricePi: "0",
        piAmount: 0,
        displayPricePi: "Free",
        cadence: spec.cadence,
        tagline: spec.tagline,
        features: spec.features,
        refundPolicy: spec.refundPolicy,
        rateSource: quote.rateSource,
        quoteId: quote.quoteId,
        expiresAt: quote.expiresAt,
      };
    }
    const quoted = quoteUsdInPi(spec.priceUsd, quote.piUsdRate, 0);
    const suffix = spec.cadence === "monthly" ? " Pi / mo" : " Pi one-time";
    return {
      id: spec.id,
      name: spec.name,
      pricePi: quoted.pricePi,
      piAmount: quoted.piAmount,
      displayPricePi: `~${quoted.pricePi}${suffix}`,
      cadence: spec.cadence,
      tagline: spec.tagline,
      features: spec.features,
      refundPolicy: spec.refundPolicy,
      rateSource: quote.rateSource,
      quoteId: quote.quoteId,
      expiresAt: quote.expiresAt,
    };
  });
}
