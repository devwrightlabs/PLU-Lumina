// Public PegPay SDK / API client for PLU-Lumina Cloudflare Worker.
// Calls GET /v1/dashboard/price (public, no secret required) and optionally
// POST /v1/quotes (when PEGPAY_API_KEY is configured) for server-side rate locks.
// When env.PEGPAY is a Service Binding, requests go to https://pegpay.internal
// through that binding and never use global fetch (avoids pages.dev -> pages.dev 1042).

export const DEFAULT_PEGPAY_API_URL = "https://pi-gateway-app.pages.dev";
export const DEFAULT_FALLBACK_PI_USD_RATE = 0.5;
const PEGPAY_TIMEOUT_MS = 4500;
const LAST_KNOWN_TTL_MS = 15 * 60 * 1000;
const PEGPAY_SERVICE_ORIGIN = "https://pegpay.internal";
const PEGPAY_SERVICE_CACHE_KEY = "service:PEGPAY";

// Keyed by normalized baseUrl, or "service:PEGPAY" for the service binding,
// so last-known fallback caching does not collide across transports.
const lastKnownRates = new Map();

export function resetPegPayRateCache() {
  lastKnownRates.clear();
}

function decimalToScaled(value, scale) {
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
  const w = parts[0];
  const f = parts[1] || "";
  const frac = (f + "0".repeat(scale)).slice(0, scale);
  let n = BigInt(w || "0") * 10n ** BigInt(scale) + BigInt(frac || "0");
  if (f.length > scale && Number(f[scale]) >= 5) n += 1n;
  return neg ? -n : n;
}

function ceilDivBig(a, b) {
  return (a + b - 1n) / b;
}

function scaledToNumber(n, scale) {
  const neg = n < 0n;
  const a = neg ? -n : n;
  const base = 10n ** BigInt(scale);
  const v = Number(a / base) + Number(a % base) / Number(base);
  return neg ? -v : v;
}

export function formatPi2(n) {
  if (!Number.isFinite(n) || n < 0) return "0.00";
  return (Math.round(n * 100) / 100).toFixed(2);
}

/**
 * Exact integer cents/stroops conversion matching PegPay's quoteUsdInPi().
 * Returns piAmount rounded up to 6 decimal places.
 */
export function quoteUsdInPi(usdAmount, piUsdRate, buffer = 0) {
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

export function getPegPayConfig(env) {
  const rawUrl = typeof env?.PEGPAY_API_URL === "string" ? env.PEGPAY_API_URL.trim() : "";
  const baseUrl = (rawUrl || DEFAULT_PEGPAY_API_URL).replace(/\/+$/, "");
  const apiKey = typeof env?.PEGPAY_API_KEY === "string" ? env.PEGPAY_API_KEY.trim() : "";
  const useBinding = Boolean(env?.PEGPAY && typeof env.PEGPAY.fetch === "function");
  return {
    baseUrl: useBinding ? PEGPAY_SERVICE_ORIGIN : baseUrl,
    cacheKey: useBinding ? PEGPAY_SERVICE_CACHE_KEY : baseUrl,
    apiKey,
    useBinding,
    binding: useBinding ? env.PEGPAY : null,
  };
}

function pegpayFetch(cfg, url, init) {
  if (cfg.useBinding) return cfg.binding.fetch(url, init);
  return fetch(url, init);
}

function warnPegPay(message, detail) {
  // Never log API keys or Authorization headers.
  if (detail === undefined) console.warn("[pegpay] " + message);
  else console.warn("[pegpay] " + message, detail);
}

function getFallbackRate(cacheKey) {
  const cached = lastKnownRates.get(cacheKey);
  if (cached && Date.now() - cached.savedAt <= LAST_KNOWN_TTL_MS && cached.rate > 0) {
    return cached.rate;
  }
  return DEFAULT_FALLBACK_PI_USD_RATE;
}

/**
 * Fetch live Pi/USD rate from PegPay public endpoint GET /v1/dashboard/price.
 * Gracefully falls back to last-known or default rate if PegPay is unreachable or times out.
 */
export async function fetchPegPayQuote(env) {
  const cfg = getPegPayConfig(env);
  const headers = { Accept: "application/json" };
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;

  try {
    const res = await pegpayFetch(cfg, `${cfg.baseUrl}/v1/dashboard/price`, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(PEGPAY_TIMEOUT_MS),
    });
    if (!res.ok) {
      warnPegPay("price quote returned non-OK status", res.status);
    } else {
      const data = await res.json().catch(() => null);
      const rawRate = data && typeof data === "object" ? (data.piUsdRate ?? data.priceUsd) : null;
      const piUsdRate = typeof rawRate === "number" ? rawRate : Number(rawRate);
      if (Number.isFinite(piUsdRate) && piUsdRate > 0) {
        lastKnownRates.set(cfg.cacheKey, { rate: piUsdRate, savedAt: Date.now() });
        const fetchedAt =
          typeof data.fetchedAt === "number" && Number.isFinite(data.fetchedAt)
            ? new Date(data.fetchedAt).toISOString()
            : new Date().toISOString();
        return {
          piUsdRate,
          rateSource: "pegpay",
          upstreamSource: typeof data.source === "string" && data.source ? data.source : "pegpay",
          quotedAt: fetchedAt,
          expiresAt: new Date(Date.now() + 90_000).toISOString(),
          quoteId: null,
          isLive: Boolean(data.isLive ?? true),
        };
      }
      warnPegPay("price quote returned invalid data");
    }
  } catch (err) {
    warnPegPay("price quote failed", err instanceof Error ? err.message : String(err));
  }

  return {
    piUsdRate: getFallbackRate(cfg.cacheKey),
    rateSource: "fallback",
    upstreamSource: "fallback",
    quotedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 90_000).toISOString(),
    quoteId: null,
    isLive: false,
  };
}

/**
 * Lock a Pi amount server-side for checkout.
 * Uses PegPay POST /v1/quotes when PEGPAY_API_KEY is configured, otherwise
 * computes from public GET /v1/dashboard/price (with graceful fallback).
 */
export async function createPegPayRateLock(usdAmount, env) {
  const cfg = getPegPayConfig(env);
  if (cfg.apiKey) {
    try {
      const res = await pegpayFetch(cfg, `${cfg.baseUrl}/v1/quotes`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          Authorization: `Bearer ${cfg.apiKey}`,
        },
        body: JSON.stringify({ usdAmount }),
        signal: AbortSignal.timeout(PEGPAY_TIMEOUT_MS),
      });
      if (!res.ok) {
        warnPegPay("rate lock returned non-OK status", res.status);
      } else {
        const data = await res.json().catch(() => null);
        const piAmount = Number(data?.piAmount);
        const piUsdRate = Number(data?.piUsdRate);
        if (Number.isFinite(piAmount) && piAmount > 0 && Number.isFinite(piUsdRate) && piUsdRate > 0) {
          lastKnownRates.set(cfg.cacheKey, { rate: piUsdRate, savedAt: Date.now() });
          const expiresAt =
            typeof data.expiresAt === "number" && Number.isFinite(data.expiresAt)
              ? new Date(data.expiresAt).toISOString()
              : typeof data.expiresAt === "string"
                ? data.expiresAt
                : new Date(Date.now() + 90_000).toISOString();
          return {
            piAmount,
            pricePi: formatPi2(piAmount),
            piUsdRate,
            rateSource: "pegpay",
            quoteId: typeof data.quoteId === "string" ? data.quoteId : null,
            expiresAt,
            buffer: typeof data.buffer === "number" ? data.buffer : 0.02,
          };
        }
        warnPegPay("rate lock returned invalid data");
      }
    } catch (err) {
      warnPegPay("rate lock failed", err instanceof Error ? err.message : String(err));
    }
  }

  const quote = await fetchPegPayQuote(env);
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

export function buildQuotedPlans(planSpecs, quote) {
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
