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
  "Unrecognized address or URL format — paste a valid Pi wallet address (G...), https:// URL, or domain (e.g. example.com) to scan";

function isShieldHttpUrl(value: string): boolean {
  if (!/^https?:\/\//i.test(value)) return false;
  try {
    const parsed = new URL(value);
    return (parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.hostname.includes(".");
  } catch {
    return false;
  }
}

const SHIELD_BARE_DOMAIN =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}(?:[\/:?#][^\s]*)?$/i;

/** Bare domain such as "example.com" or "minepi-claim.xyz/airdrop" (no scheme, no whitespace). */
function isShieldBareDomain(value: string): boolean {
  if (!value || /\s/.test(value) || /^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return false;
  if (!SHIELD_BARE_DOMAIN.test(value)) return false;
  try {
    const parsed = new URL(`https://${value}`);
    return parsed.hostname.includes(".");
  } catch {
    return false;
  }
}

const SHIELD_SUSPICIOUS_TLDS = new Set([
  "xyz", "top", "click", "zip", "mov", "gq", "tk", "ml", "cf", "ga", "buzz", "work", "rest", "country", "kim", "loan", "men", "icu", "monster", "quest", "cfd", "sbs",
]);
const SHIELD_PHISHING_KEYWORDS = /(claim|airdrop|air-drop|bonus|giveaway|give-away|reward|free-?pi|unlock|verify|wallet-?sync|kyc|support)/i;

function isOfficialPiHost(hostname: string): boolean {
  return /(^|\.)minepi\.com$|(^|\.)pinet\.com$|(^|\.)pi-apps\.github\.io$/.test(hostname);
}

/** Returns the URL string to scan: bare domains are normalized to https://<domain>. */
function resolveShieldUrl(value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  if (isShieldHttpUrl(v)) return v;
  if (isShieldBareDomain(v)) return `https://${v}`;
  return null;
}

/** True when a single-token input is a G address, C contract id, secret-key-shaped string, or http(s) URL. */
function isRecognizedShieldToken(value: string): boolean {
  const upper = value.toUpperCase();
  if (SHIELD_G_ADDRESS.test(upper) || SHIELD_C_CONTRACT.test(upper)) return true;
  if (/^S[A-Z2-7]{55}$/.test(upper)) return true; // secret-shaped: handled by the high-risk secret finding
  return isShieldHttpUrl(value) || isShieldBareDomain(value);
}

const SHIELD_TRAILING_PUNCT = /[.,)\]!?;:'"”’]+$/;
const SHIELD_LEADING_PUNCT = /^[(\[{"'“‘<]+/;

function stripShieldPunctuation(token: string): string {
  return token.replace(SHIELD_LEADING_PUNCT, "").replace(SHIELD_TRAILING_PUNCT, "");
}

/** Stable dedupe key so the same link in text + url field (or repeated) is scanned once. */
function shieldUrlKey(value: string): string {
  try {
    const u = new URL(value);
    const path = u.pathname.replace(/\/+$/, "");
    return `${u.protocol}//${u.hostname.toLowerCase()}${u.port ? `:${u.port}` : ""}${path}${u.search}`;
  } catch {
    return value.toLowerCase();
  }
}

/** Extract every http(s) URL and bare domain from pasted text (standalone or embedded). */
function extractShieldTargetsFromText(text: string): string[] {
  const out: string[] = [];
  if (!text) return out;
  for (const raw of text.split(/\s+/)) {
    const token = stripShieldPunctuation(raw.trim());
    if (!token) continue;
    const resolved = resolveShieldUrl(token);
    if (resolved) out.push(resolved);
  }
  return out;
}


const SHIELD_MESSAGE_CONTEXT =
  /\b(pi|wallet|passphrase|seed|secret|airdrop|claim|kyc|token|contract|mnemonic|scam|phishing|unlock|verify|bonus|giveaway|reward)\b/i;

function hasEmbeddedShieldAddress(text: string): boolean {
  return /\b[GCS][A-Z2-7]{55}\b/i.test(text);
}

/** Multi-word text is scannable only when it contains a URL, domain, address, or scam/crypto context. */
function isMeaningfulShieldMessage(text: string): boolean {
  if (!text) return false;
  if (extractShieldTargetsFromText(text).length > 0) return true;
  if (hasEmbeddedShieldAddress(text)) return true;
  if (PHISHING_PATTERNS.some((pattern) => pattern.test(text))) return true;
  return SHIELD_MESSAGE_CONTEXT.test(text);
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
  if (urlTrim && !isShieldHttpUrl(urlTrim) && !isShieldBareDomain(urlTrim)) {
    return unrecognized();
  }
  // A single token pasted into the message box is treated as an address/URL candidate.
  if (textTrim && !/\s/.test(textTrim) && !isRecognizedShieldToken(textTrim)) {
    return unrecognized();
  }
  // Empty / whitespace-only submissions, and multi-word garbage with no address, URL, domain,
  // or scam/crypto message context, are unrecognized rather than a false "low" result.
  if (!textTrim && !urlTrim && !addressTrim) {
    return unrecognized();
  }
  if (textTrim && /\s/.test(textTrim) && !urlTrim && !addressTrim && !isMeaningfulShieldMessage(textTrim)) {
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
  // Bare domains (in the link field, or a single token in the message box) are scanned as https:// URLs.
  const urlCandidates: string[] = [];
  const seenUrls = new Set<string>();
  const addCandidate = (value: string | null) => {
    if (!value) return;
    const key = shieldUrlKey(value);
    if (seenUrls.has(key)) return;
    seenUrls.add(key);
    urlCandidates.push(value);
  };
  addCandidate(resolveShieldUrl(urlTrim));
  // Every http(s) URL or bare domain inside the message box — standalone or embedded in a sentence.
  for (const target of extractShieldTargetsFromText(textTrim)) addCandidate(target);

  for (const candidate of urlCandidates) {
    const bareDomain = !/^https?:\/\//i.test(candidate) ? false : urlTrim && isShieldBareDomain(urlTrim) || isShieldBareDomain(textTrim);
    try {
      const url = new URL(candidate);
      const hostname = url.hostname.toLowerCase();
      const tld = hostname.split(".").pop() ?? "";
      const hostAndPath = `${hostname}${url.pathname}${url.search}`;
      if (bareDomain) {
        findings.push({ level: "low", message: `Checked ${hostname} as https://${hostname}.` });
      }
      if (url.protocol !== "https:") {
        findings.push({ level: "medium", message: "The link is not HTTPS." });
      }
      if (!isOfficialPiHost(hostname) && /(^|[.-])(minepi|pi-?network|pinetwork|pinet)([.-]|$)/.test(hostname)) {
        findings.push({
          level: "high",
          message: `${hostname} imitates an official Pi Network domain. Treat it as phishing.`,
        });
      }
      if (SHIELD_SUSPICIOUS_TLDS.has(tld)) {
        findings.push({
          level: "high",
          message: `The .${tld} domain ending is frequently used by phishing sites.`,
        });
      }
      const keyword = hostAndPath.match(SHIELD_PHISHING_KEYWORDS);
      if (keyword && !isOfficialPiHost(hostname)) {
        findings.push({
          level: "high",
          message: `The link contains the phishing keyword "${keyword[1]}". Do not enter your Pi passphrase.`,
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
  const seenFindings = new Set<string>();
  const deduped = findings.filter((f) => {
    const key = `${f.level}|${f.message}`;
    if (seenFindings.has(key)) return false;
    seenFindings.add(key);
    return true;
  });
  findings.length = 0;
  findings.push(...deduped);

  // Informational normalization notes never count as a finding on their own.
  const meaningful = findings.filter((f) => !/^Checked .+ as https:\/\//.test(f.message));
  if (meaningful.length !== findings.length) {
    findings.length = 0;
    findings.push(...meaningful);
  }
  if (meaningful.length === 0) {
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