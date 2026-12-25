import { useState } from "react";
import { inspectAddress } from "@workspace/studio-core";
import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { CopySafeAddress } from "../components/CopySafeAddress";
import { apiDownload, apiJson } from "../lib/api";

function Page({ title, kicker, children }: { title: string; kicker: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-[430px] px-4 py-6 sm:max-w-3xl">
      <p className="text-xs font-semibold tracking-[0.15em] text-[#F0C040] uppercase">{kicker}</p>
      <h1 className="mt-2 text-3xl font-black text-gold-gradient">{title}</h1>
      <div className="mt-6 space-y-4">{children}</div>
    </div>
  );
}

export function HistoryPage() {
  const [address, setAddress] = useState("");
  const [rows, setRows] = useState<{ id: string; createdAt: string; direction: string; amount: string; hash: string }[]>([]);
  const [state, setState] = useState<"empty" | "loading" | "error" | "success">("empty");
  const [error, setError] = useState("");
  const [sandbox, setSandbox] = useState(false);

  const load = async () => {
    setState("loading");
    try {
      const result = await apiJson<{ payments: typeof rows; sandbox: boolean }>("/intel/history", {
        method: "POST",
        body: JSON.stringify({ network: "mainnet", address }),
      });
      const payments = Array.isArray(result?.payments) ? result.payments : [];
      setRows(payments);
      setSandbox(Boolean(result?.sandbox));
      setState(payments.length ? "success" : "empty");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load history.");
      setState("error");
    }
  };

  return (
    <Page kicker="On-chain intelligence" title="History">
      <CopySafeAddress id="history-address" label="Wallet address" value={address} onChange={setAddress} />
      <button type="button" className="btn-gold-shimmer min-h-11 w-full rounded-xl text-xs font-black uppercase" onClick={load} disabled={!inspectAddress(address).ok}>
        Load Pi history
      </button>
      {state === "loading" && <div className="h-24 animate-pulse rounded-xl bg-white/5" />}
      {state === "error" && (
        <div className="rounded-xl border border-amber-400/30 p-4 text-sm text-amber-200">
          <p>{error}</p>
          <button type="button" className="mt-2 text-xs font-bold text-[#F0C040]" onClick={load}>Retry</button>
        </div>
      )}
      {state === "empty" && <p className="text-sm text-white/50">Paste a public Pi address to read its payment history. Nothing is custodied here.</p>}
      {sandbox && state === "success" && <p className="text-xs text-white/40">Showing sandbox chain data because the live Horizon feed was unavailable.</p>}
      {rows.map((row) => (
        <div key={row.id} className="rounded-xl border border-white/10 px-3 py-3 text-sm">
          <p className="font-semibold">{row.direction} {row.amount} π</p>
          <p className="text-xs text-white/40">{row.createdAt}</p>
        </div>
      ))}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className="min-h-11 rounded-xl border border-white/10 text-xs font-bold" disabled={!inspectAddress(address).ok} onClick={() => apiDownload("/intel/receipts", { network: "mainnet", address, format: "csv" }, "lumina-tax.csv")}>
          Export CSV
        </button>
        <button type="button" className="min-h-11 rounded-xl border border-white/10 text-xs font-bold" disabled={!inspectAddress(address).ok} onClick={() => apiDownload("/intel/receipts", { network: "mainnet", address, format: "pdf" }, "lumina-receipts.pdf")}>
          Export PDF
        </button>
      </div>
    </Page>
  );
}

const SHIELD_UNRECOGNIZED =
  "Unrecognized address or URL format — paste a valid Pi wallet address (G...), https:// URL, or domain (e.g. example.com) to scan";
const SHIELD_EMPTY =
  "Paste an address, message, or URL first.";

export function ShieldPage() {
  const [text, setText] = useState("");
  const [url, setUrl] = useState("");
  const [address, setAddress] = useState("");
  const [findings, setFindings] = useState<{ level: string; message: string }[]>([]);
  const [state, setState] = useState<"empty" | "loading" | "error" | "success">("empty");
  const [error, setError] = useState("");

  const run = async () => {
    if (!text.trim() && !url.trim() && !address.trim()) {
      setFindings([]);
      setError(SHIELD_EMPTY);
      setState("error");
      return;
    }
    setState("loading");
    try {
      const result = await apiJson<{ findings: typeof findings; valid?: boolean }>("/intel/shield", {
        method: "POST",
        body: JSON.stringify({ text, url, address }),
      });
      const scanFindings = Array.isArray(result?.findings) ? result.findings : [];
      const unrecognized = result.valid === false || scanFindings.some((f) => f.level === "invalid");
      if (unrecognized) {
        setFindings([]);
        setError(scanFindings[0]?.message || SHIELD_UNRECOGNIZED);
        setState("error");
        return;
      }
      setFindings(scanFindings);
      setState("success");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Shield check failed.");
      setState("error");
    }
  };

  return (
    <Page kicker="Lumina Shield" title="Scam checker">
      <label htmlFor="shield-message" className="sr-only">Message, wallet address, URL, or domain to check</label>
      <textarea id="shield-message" aria-label="Message, wallet address, URL, or domain to check" value={text} aria-invalid={state === "error" ? true : undefined} onChange={(e) => { setText(e.target.value); if (state === "error") { setState("empty"); setError(""); } }} placeholder="Paste a message, Pi wallet address (G...), https:// URL, or domain (e.g. example.com)" className="input-lumina min-h-24 w-full rounded-xl px-3 py-2 text-sm" />
      <label htmlFor="shield-url" className="sr-only">https:// URL or domain</label>
      <input id="shield-url" aria-label="https:// URL or domain" value={url} aria-invalid={state === "error" ? true : undefined} onChange={(e) => { setUrl(e.target.value); if (state === "error") { setState("empty"); setError(""); } }} placeholder="https:// URL or domain (e.g. example.com)" className="input-lumina min-h-11 w-full rounded-xl px-3 text-sm" />
      <CopySafeAddress id="shield-address" label="Address they asked you to use" value={address} onChange={setAddress} />
      <button type="button" className="btn-gold-shimmer min-h-11 w-full rounded-xl text-xs font-black uppercase" onClick={run}>
        Check with Lumina Shield
      </button>
      {state === "loading" && <div className="h-20 animate-pulse rounded-xl bg-white/5" />}
      {state === "error" && (
        <div data-state="error" role="alert" className="rounded-xl border border-[#C4654A]/40 bg-[#3A241C] px-3 py-3 text-sm leading-6 text-[#F3EDE1]">
          <p>{error}</p>
          <button type="button" className="mt-2 min-h-10 rounded-xl border border-[#E2B15A]/40 px-3 text-xs font-semibold text-[#E2B15A]" onClick={run}>
            {error === SHIELD_UNRECOGNIZED || error === SHIELD_EMPTY ? "Edit input & check again" : "Retry"}
          </button>
        </div>
      )}
      {state === "empty" && <p className="text-sm text-white/50">Paste a message, Pi wallet address (G...), https:// URL, or domain (e.g. example.com). Shield never asks for a secret key.</p>}
      {findings.map((finding) => (
        <p key={finding.message} className="rounded-xl border border-white/10 px-3 py-3 text-sm text-white/70">{finding.level}: {finding.message}</p>
      ))}
    </Page>
  );
}

export function WatchtowerPage() {
  const [draft, setDraft] = useState("");
  const [addresses, setAddresses] = useState<string[]>([]);
  const [lockups, setLockups] = useState<{ id: string; address: string; amount: string; unlockAt: string; status: string }[]>([]);
  const [alerts, setAlerts] = useState<{ id: string; kind: string; amount: string; note: string; address: string }[]>([]);
  const [state, setState] = useState<"empty" | "loading" | "error" | "success">("empty");
  const [error, setError] = useState("");

  const add = () => {
    const inspected = inspectAddress(draft);
    if (!inspected.ok) return;
    setAddresses((list) => (list.includes(inspected.value) ? list : [...list, inspected.value]));
    setDraft("");
  };

  const load = async () => {
    setState("loading");
    try {
      const result = await apiJson<{ lockups: typeof lockups; alerts: typeof alerts }>("/intel/watchtower", {
        method: "POST",
        body: JSON.stringify({ network: "mainnet", addresses }),
      });
      setLockups(Array.isArray(result?.lockups) ? result.lockups : []);
      setAlerts(Array.isArray(result?.alerts) ? result.alerts : []);
      setState("success");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Watchtower couldn't refresh.");
      setState("error");
    }
  };

  return (
    <Page kicker="Lockup watchtower" title="Unlock calendar">
      <CopySafeAddress id="watch-address" label="Add a wallet" value={draft} onChange={setDraft} />
      <button type="button" className="min-h-11 w-full rounded-xl border border-white/10 text-xs font-bold" onClick={add}>
        Add wallet
      </button>
      {addresses.length === 0 && <p className="text-sm text-white/50">Watch more than one public address. PLU-Lumina only reads the chain.</p>}
      {addresses.map((address) => (
        <p key={address} className="font-mono text-xs text-white/60">{address.slice(0, 8)}…{address.slice(-8)}</p>
      ))}
      <button type="button" className="btn-gold-shimmer min-h-11 w-full rounded-xl text-xs font-black uppercase" onClick={load} disabled={addresses.length === 0}>
        Refresh watchtower
      </button>
      {state === "loading" && <div className="h-24 animate-pulse rounded-xl bg-white/5" />}
      {state === "error" && <button type="button" className="text-sm text-amber-200" onClick={load}>{error} Retry</button>}
      {lockups.map((event) => (
        <div key={event.id} className="rounded-xl border border-white/10 px-3 py-3 text-sm">
          <p>{event.amount} π · {event.status}</p>
          <p className="text-xs text-white/40">Unlock {event.unlockAt}</p>
        </div>
      ))}
      <h2 className="text-sm font-bold text-[#F0C040]">Whale and exchange alerts</h2>
      {alerts.length === 0 && state === "success" && <p className="text-sm text-white/50">No whale or exchange-pattern movements on the watched wallets.</p>}
      {alerts.map((alert) => (
        <div key={alert.id} className="rounded-xl border border-white/10 px-3 py-3 text-sm">
          <p className="font-semibold">{alert.kind} · {alert.amount} π</p>
          <p className="text-xs text-white/40">{alert.note}</p>
        </div>
      ))}
    </Page>
  );
}

export function PortfolioPage() {
  const [draft, setDraft] = useState("");
  const [addresses, setAddresses] = useState<string[]>([]);
  const [data, setData] = useState<{ totalPi: string; totalUsd: number; priceUsd: number; series: { t: string; usd: number }[]; sandbox: boolean; wallets: { address: string; balance: string; usd: number }[] } | null>(null);
  const [state, setState] = useState<"empty" | "loading" | "error" | "success">("empty");
  const [error, setError] = useState("");

  const load = async () => {
    setState("loading");
    try {
      const result = await apiJson<NonNullable<typeof data>>("/intel/portfolio", {
        method: "POST",
        body: JSON.stringify({ network: "mainnet", addresses }),
      });
      setData({ ...result, series: Array.isArray(result?.series) ? result.series : [], wallets: Array.isArray(result?.wallets) ? result.wallets : [] });
      setState("success");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load the portfolio.");
      setState("error");
    }
  };

  return (
    <Page kicker="Read-only portfolio" title="Pi valuation">
      <CopySafeAddress id="port-address" label="Add a wallet" value={draft} onChange={setDraft} />
      <button
        type="button"
        className="min-h-11 w-full rounded-xl border border-white/10 text-xs font-bold"
        onClick={() => {
          const inspected = inspectAddress(draft);
          if (inspected.ok) setAddresses((list) => (list.includes(inspected.value) ? list : [...list, inspected.value]));
          setDraft("");
        }}
      >
        Add wallet
      </button>
      <button type="button" className="btn-gold-shimmer min-h-11 w-full rounded-xl text-xs font-black uppercase" onClick={load} disabled={addresses.length === 0}>
        Refresh valuation
      </button>
      {state === "empty" && <p className="text-sm text-white/50">Add public addresses to see a read-only Pi balance and USD estimate.</p>}
      {state === "loading" && <div className="h-40 animate-pulse rounded-xl bg-white/5" />}
      {state === "error" && <button type="button" className="text-sm text-amber-200" onClick={load}>{error} Retry</button>}
      {data && (
        <>
          <p className="text-2xl font-black text-gold-gradient">{data.totalPi} π</p>
          <p className="text-sm text-white/60">About ${data.totalUsd} at ${data.priceUsd} / π</p>
          {data.sandbox && <p className="text-xs text-white/40">Sandbox price or chain data is in use.</p>}
          <div className="h-48">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data.series}>
                <XAxis dataKey="t" hide />
                <YAxis hide />
                <Tooltip />
                <Line type="monotone" dataKey="usd" stroke="#F0C040" dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
    </Page>
  );
}
