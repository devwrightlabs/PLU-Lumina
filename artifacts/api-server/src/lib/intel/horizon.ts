import { inspectAddress, networkConfig, type StudioNetwork } from "@workspace/studio-core";
import {
  classifyWhale,
  sandboxBalance,
  sandboxLockups,
  sandboxPayments,
  sandboxPriceSeries,
  type ChainPayment,
  type LockupEvent,
  type WhaleAlert,
} from "./sandbox";

async function liveJson(url: string): Promise<unknown | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function loadPayments(network: StudioNetwork, address: string): Promise<{
  payments: ChainPayment[];
  sandbox: boolean;
  unreachable: boolean;
}> {
  const inspected = inspectAddress(address);
  if (!inspected.ok) return { payments: [], sandbox: false, unreachable: false };
  const mode = process.env.STUDIO_CHAIN_MODE ?? "auto";
  if (mode !== "sandbox") {
    const body = (await liveJson(
      `${networkConfig(network).horizon}/accounts/${inspected.value}/payments?order=desc&limit=50`,
    )) as { _embedded?: { records?: Record<string, string>[] } } | null;
    if (body?._embedded?.records) {
      const payments = body._embedded.records
        .filter((r) => r.type === "payment" && (!r.asset_type || r.asset_type === "native"))
        .map((r) => {
          const inbound = r.to === inspected.value;
          return {
            id: r.id ?? r.transaction_hash ?? "",
            hash: r.transaction_hash ?? "",
            createdAt: r.created_at ?? "",
            from: r.from ?? "",
            to: r.to ?? "",
            amount: r.amount ?? "0",
            asset: "PI" as const,
            memo: "",
            direction: inbound ? ("in" as const) : ("out" as const),
          };
        });
      return { payments, sandbox: false, unreachable: false };
    }
    if (mode === "live") return { payments: [], sandbox: false, unreachable: true };
  }
  return { payments: sandboxPayments(inspected.value, network), sandbox: true, unreachable: false };
}

export async function loadAccount(network: StudioNetwork, address: string): Promise<{
  balance: string;
  sandbox: boolean;
  unreachable: boolean;
  active: boolean;
}> {
  const inspected = inspectAddress(address);
  if (!inspected.ok) return { balance: "0", sandbox: false, unreachable: false, active: false };
  const mode = process.env.STUDIO_CHAIN_MODE ?? "auto";
  if (mode !== "sandbox") {
    const body = (await liveJson(`${networkConfig(network).horizon}/accounts/${inspected.value}`)) as
      | { balances?: { asset_type: string; balance: string }[] }
      | null;
    if (body?.balances) {
      const native = body.balances.find((b) => b.asset_type === "native");
      return { balance: native?.balance ?? "0", sandbox: false, unreachable: false, active: true };
    }
    if (mode === "live") return { balance: "0", sandbox: false, unreachable: true, active: false };
  }
  return { balance: sandboxBalance(inspected.value), sandbox: true, unreachable: false, active: true };
}

export async function loadLockups(network: StudioNetwork, addresses: string[]): Promise<{
  events: LockupEvent[];
  sandbox: boolean;
}> {
  const events: LockupEvent[] = [];
  let sandbox = false;
  for (const address of addresses) {
    const inspected = inspectAddress(address);
    if (!inspected.ok) continue;
    const mode = process.env.STUDIO_CHAIN_MODE ?? "auto";
    if (mode !== "sandbox") {
      const body = (await liveJson(
        `${networkConfig(network).horizon}/claimable_balances?claimant=${inspected.value}&limit=50`,
      )) as { _embedded?: { records?: { id: string; amount: string; last_modified_time?: string }[] } } | null;
      if (body?._embedded?.records) {
        for (const row of body._embedded.records) {
          events.push({
            id: row.id,
            address: inspected.value,
            amount: row.amount,
            unlockAt: row.last_modified_time ?? new Date().toISOString(),
            status: "locked",
          });
        }
        continue;
      }
    }
    sandbox = true;
    events.push(...sandboxLockups(inspected.value));
  }
  return { events, sandbox };
}

export async function loadWhaleAlerts(network: StudioNetwork, addresses: string[]): Promise<{
  alerts: WhaleAlert[];
  sandbox: boolean;
}> {
  const alerts: WhaleAlert[] = [];
  let sandbox = false;
  for (const address of addresses) {
    const loaded = await loadPayments(network, address);
    sandbox = sandbox || loaded.sandbox;
    for (const payment of loaded.payments) {
      const alert = classifyWhale(payment, inspectAddress(address).value);
      if (alert) alerts.push(alert);
    }
  }
  return { alerts, sandbox };
}

export async function loadPrice(): Promise<{ usd: number; series: { t: string; usd: number }[]; sandbox: boolean }> {
  if (process.env.STUDIO_PRICE_MODE !== "sandbox") {
    try {
      const res = await fetch(
        "https://api.coingecko.com/api/v3/coins/pi-network/market_chart?vs_currency=usd&days=14",
        { signal: AbortSignal.timeout(5000) },
      );
      if (res.ok) {
        const body = (await res.json()) as { prices?: [number, number][] };
        const series = (body.prices ?? []).map(([t, usd]) => ({
          t: new Date(t).toISOString().slice(0, 10),
          usd: Number(usd.toFixed(4)),
        }));
        const usd = series.at(-1)?.usd;
        if (usd) return { usd, series, sandbox: false };
      }
    } catch {
      // sandbox fallback
    }
  }
  const series = sandboxPriceSeries();
  return { usd: series.at(-1)!.usd, series, sandbox: true };
}

const PHISHING_PATTERNS = [
  /seed phrase/i,
  /passphrase/i,
  /secret key/i,
  /wallet.?sync/i,
  /claim.?airdrop/i,
  /double.?your.?pi/i,
  /verify.?kyc.?immediately/i,
  /pi.?network.?support/i,
];

const SHIELD_G_ADDRESS = /^G[A-Z2-7]{55}$/;
const SHIELD_C_CONTRACT = /^C[A-Z2-7]{55}$/;

export const SHIELD_UNRECOGNIZED_MESSAGE =
  "Unrecognized address or URL format — paste a valid Pi wallet address (starts with G, 56 chars) or full https:// URL to scan";

function isShieldHttpUrl(value: string): boolean {
  if (!/^https?:\/\//i.test(value)) return false;
  try {
    const parsed = new URL(value);
    return (parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.hostname.includes(".");
  } catch {
    return false;
  }
}

/** True when a single-token input is a G address, C contract id, secret-key-shaped string, or http(s) URL. */
function isRecognizedShieldToken(value: string): boolean {
  const upper = value.toUpperCase();
  if (SHIELD_G_ADDRESS.test(upper) || SHIELD_C_CONTRACT.test(upper)) return true;
  if (/^S[A-Z2-7]{55}$/.test(upper)) return true; // secret-shaped: handled by the high-risk secret finding
  return isShieldHttpUrl(value);
}

export function checkShield(input: { text?: string; url?: string; address?: string }) {
  const unrecognized = () => ({
    findings: [{ level: "invalid" as const, message: SHIELD_UNRECOGNIZED_MESSAGE }],
    safe: false,
    valid: false,
  });

  // Validate input format FIRST, before any scam-pattern heuristics run.
  const textTrim = (input.text ?? "").trim();
  const urlTrim = (input.url ?? "").trim();
  const addressTrim = (input.address ?? "").trim();
  if (addressTrim && !(SHIELD_G_ADDRESS.test(addressTrim.toUpperCase()) || SHIELD_C_CONTRACT.test(addressTrim.toUpperCase()) || /^S[A-Z2-7]{55}$/.test(addressTrim.toUpperCase()))) {
    return unrecognized();
  }
  if (urlTrim && !isShieldHttpUrl(urlTrim)) {
    return unrecognized();
  }
  // A single token pasted into the message box is treated as an address/URL candidate.
  if (textTrim && !/\s/.test(textTrim) && !isRecognizedShieldToken(textTrim)) {
    return unrecognized();
  }

  const findings: { level: "high" | "medium" | "low" | "invalid"; message: string }[] = [];
  const blob = `${input.text ?? ""} ${input.url ?? ""}`;
  if (/S[A-Z2-7]{55}/.test(blob)) {
    findings.push({ level: "high", message: "This text contains a secret-key-shaped string. Never share it." });
  }
  for (const pattern of PHISHING_PATTERNS) {
    if (pattern.test(blob)) {
      findings.push({ level: "high", message: `Matched a known scam pattern: ${pattern.source}` });
    }
  }
  if (input.url) {
    try {
      const url = new URL(input.url);
      if (url.protocol !== "https:") {
        findings.push({ level: "medium", message: "The link is not HTTPS." });
      }
      if (!/(^|\.)minepi\.com$|(^|\.)pinet\.com$|(^|\.)pi-apps\.github\.io$/.test(url.hostname)) {
        findings.push({
          level: "medium",
          message: "This host is not a known Pi Network domain. Confirm it before you sign in.",
        });
      }
    } catch {
      findings.push({ level: "high", message: "That URL is not valid." });
    }
  }
  if (input.address && !SHIELD_C_CONTRACT.test(input.address.trim().toUpperCase())) {
    const inspected = inspectAddress(input.address);
    if (inspected.kind === "secret") {
      findings.push({ level: "high", message: inspected.message });
    } else if (!inspected.ok && inspected.kind !== "empty") {
      findings.push({ level: "medium", message: inspected.message });
    }
  }
  if (findings.length === 0) {
    findings.push({
      level: "low",
      message: "No common scam patterns found. Lumina Shield is a helper, not a guarantee.",
    });
  }
  return {
    findings,
    safe: findings.every((f) => f.level === "low"),
    valid: true,
  };
}