import { inspectAddress, networkConfig, type StudioNetwork } from "@workspace/studio-core";

export interface HorizonAccountResult {
  ok: boolean;
  active: boolean;
  unreachable: boolean;
  sandbox: boolean;
  balance: string | null;
  homeDomain: string | null;
  message: string;
}

const cache = new Map<string, { at: number; value: HorizonAccountResult }>();

function sandboxAccount(network: StudioNetwork, address: string): HorizonAccountResult {
  const currency = networkConfig(network).currency;
  // Deterministic sandbox: addresses ending in even hex-like last char are "active".
  const active = /[02468ACE]$/.test(address);
  return {
    ok: true,
    active,
    unreachable: false,
    sandbox: true,
    balance: active ? "52.1000000" : null,
    homeDomain: null,
    message: active
      ? `Sandbox chain: active on ${networkConfig(network).name}: 52.10 ${currency}`
      : `Sandbox chain: not active on ${networkConfig(network).name} yet. Activate it in the Pi Wallet first.`,
  };
}

export async function checkHorizonAccount(
  network: StudioNetwork,
  rawAddress: string,
): Promise<HorizonAccountResult> {
  const inspected = inspectAddress(rawAddress);
  if (!inspected.ok) {
    return {
      ok: false,
      active: false,
      unreachable: false,
      sandbox: false,
      balance: null,
      homeDomain: null,
      message: inspected.message,
    };
  }

  const key = `${network}:${inspected.value}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 30_000) return hit.value;

  const mode = process.env.STUDIO_CHAIN_MODE ?? "auto";
  if (mode === "sandbox") {
    const value = sandboxAccount(network, inspected.value);
    cache.set(key, { at: Date.now(), value });
    return value;
  }

  const horizon = networkConfig(network).horizon;
  try {
    const res = await fetch(`${horizon}/accounts/${inspected.value}`, {
      signal: AbortSignal.timeout(5000),
    });
    if (res.status === 404) {
      const value: HorizonAccountResult = {
        ok: true,
        active: false,
        unreachable: false,
        sandbox: false,
        balance: null,
        homeDomain: null,
        message: `Not active on ${networkConfig(network).name} yet. Activate it in the Pi Wallet first.`,
      };
      cache.set(key, { at: Date.now(), value });
      return value;
    }
    if (!res.ok) throw new Error(`Horizon HTTP ${res.status}`);
    const body = (await res.json()) as {
      balances?: { asset_type: string; balance: string }[];
      home_domain?: string;
    };
    const native = body.balances?.find((b) => b.asset_type === "native");
    const balance = native?.balance ?? "0";
    const shown = Number(balance).toFixed(2);
    const value: HorizonAccountResult = {
      ok: true,
      active: true,
      unreachable: false,
      sandbox: false,
      balance,
      homeDomain: body.home_domain ?? null,
      message: `Active on ${networkConfig(network).name}: ${shown} ${networkConfig(network).currency}`,
    };
    cache.set(key, { at: Date.now(), value });
    return value;
  } catch {
    if (mode === "live") {
      return {
        ok: true,
        active: false,
        unreachable: true,
        sandbox: false,
        balance: null,
        homeDomain: null,
        message: `Couldn't reach ${networkConfig(network).name}. The address format is valid; try again.`,
      };
    }
    const value = sandboxAccount(network, inspected.value);
    cache.set(key, { at: Date.now(), value });
    return value;
  }
}

export async function fetchFeeStats(network: StudioNetwork): Promise<{ fee: string; sandbox: boolean }> {
  const mode = process.env.STUDIO_CHAIN_MODE ?? "auto";
  if (mode !== "sandbox") {
    try {
      const res = await fetch(`${networkConfig(network).horizon}/fee_stats`, {
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) {
        const body = (await res.json()) as { last_ledger_base_fee?: string; fee_charged?: { min?: string } };
        const base = Number(body.last_ledger_base_fee ?? body.fee_charged?.min ?? "100000");
        const fee = ((base * 3) / 10_000_000).toFixed(7);
        return { fee, sandbox: false };
      }
    } catch {
      // fall through to sandbox estimate
    }
  }
  return { fee: "0.0300000", sandbox: true };
}

export interface ProgressStep {
  id: string;
  title: string;
  done: boolean;
  detail: string;
}

export async function readChainProgress(input: {
  network: StudioNetwork;
  code: string;
  issuer: string;
  distributor: string;
  homeDomain: string;
}): Promise<{ steps: ProgressStep[]; sandbox: boolean; unreachable: boolean }> {
  const issuer = inspectAddress(input.issuer);
  const distributor = inspectAddress(input.distributor);
  if (!issuer.ok || !distributor.ok) {
    return {
      sandbox: false,
      unreachable: false,
      steps: [
        { id: "trustline", title: "Distributor adds the token", done: false, detail: "Add both wallet addresses first." },
        { id: "mint", title: "Issuer mints the supply", done: false, detail: "Waiting for wallets." },
        { id: "domain", title: "Link your website", done: false, detail: "Waiting for wallets." },
        { id: "toml", title: "pi.toml linked", done: false, detail: "Waiting for wallets." },
        { id: "checks", title: "Every listing check passes", done: false, detail: "Waiting for wallets." },
      ],
    };
  }

  const mode = process.env.STUDIO_CHAIN_MODE ?? "auto";
  const horizon = networkConfig(input.network).horizon;

  const sandboxSteps = (): ProgressStep[] => [
    { id: "trustline", title: "Distributor adds the token", done: false, detail: "Sandbox chain: waiting for the trustline." },
    { id: "mint", title: "Issuer mints the supply", done: false, detail: "Sandbox chain: waiting for the mint." },
    { id: "domain", title: "Link your website", done: false, detail: "Sandbox chain: home domain not set yet." },
    { id: "toml", title: "pi.toml linked", done: false, detail: "Sandbox chain: pi.toml link not found yet." },
    { id: "checks", title: "Every listing check passes", done: false, detail: "Run the pi.toml checks after hosting the file." },
  ];

  if (mode === "sandbox") {
    return { steps: sandboxSteps(), sandbox: true, unreachable: false };
  }

  try {
    const [distRes, issuerRes, assetRes] = await Promise.all([
      fetch(`${horizon}/accounts/${distributor.value}`, { signal: AbortSignal.timeout(5000) }),
      fetch(`${horizon}/accounts/${issuer.value}`, { signal: AbortSignal.timeout(5000) }),
      fetch(
        `${horizon}/assets?asset_code=${encodeURIComponent(input.code)}&asset_issuer=${issuer.value}`,
        { signal: AbortSignal.timeout(5000) },
      ),
    ]);

    const distBody = distRes.ok
      ? ((await distRes.json()) as { balances?: { asset_code?: string; asset_issuer?: string; balance: string }[] })
      : null;
    const issuerBody = issuerRes.ok ? ((await issuerRes.json()) as { home_domain?: string }) : null;
    const assetBody = assetRes.ok
      ? ((await assetRes.json()) as {
          _embedded?: { records?: { _links?: { toml?: { href?: string } } }[] };
        })
      : null;

    const trust = distBody?.balances?.find(
      (b) => b.asset_code === input.code && b.asset_issuer === issuer.value,
    );
    const minted = Boolean(trust && Number(trust.balance) > 0);
    const domainSet = issuerBody?.home_domain === input.homeDomain;
    const tomlHref = assetBody?._embedded?.records?.[0]?._links?.toml?.href;
    const tomlLinked = tomlHref === `https://${input.homeDomain}/.well-known/pi.toml`;

    return {
      sandbox: false,
      unreachable: false,
      steps: [
        {
          id: "trustline",
          title: "Distributor adds the token",
          done: Boolean(trust),
          detail: trust ? "Found on chain." : "Waiting for the Distributor trustline.",
        },
        {
          id: "mint",
          title: "Issuer mints the supply",
          done: minted,
          detail: minted ? "Distributor balance is above 0." : "Waiting for the mint payment.",
        },
        {
          id: "domain",
          title: "Link your website",
          done: domainSet,
          detail: domainSet ? "Issuer home domain matches." : "Waiting for the Issuer home domain.",
        },
        {
          id: "toml",
          title: "pi.toml linked",
          done: tomlLinked,
          detail: tomlLinked ? "Horizon points at your pi.toml." : "Waiting for the pi.toml link.",
        },
        {
          id: "checks",
          title: "Every listing check passes",
          done: false,
          detail: "Pi adds tokens to the Pi Wallet after its own scan, on its own schedule.",
        },
      ],
    };
  } catch {
    if (mode === "live") {
      return { steps: sandboxSteps().map((s) => ({ ...s, detail: "Couldn't reach the chain. Try again." })), sandbox: false, unreachable: true };
    }
    return { steps: sandboxSteps(), sandbox: true, unreachable: false };
  }
}
