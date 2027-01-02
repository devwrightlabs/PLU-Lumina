import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { inspectAddress } from "@workspace/studio-core";
import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { CopySafeAddress } from "../components/CopySafeAddress";
import { buildUnlockCalendarIcs, countExportableUnlocks, findNextUnlock, formatUnlockPi, shortenAddress } from "../lib/unlockCalendar";
import { renderPortfolioSnapshot, SEED_PHRASE_REMINDER } from "../lib/portfolioSnapshot";
import { shareOrDownloadSnapshot, downloadSnapshot } from "../lib/snapshotShare";
import { recordPortfolioCheck, checkUserId, priceTrendPercent, portfolioLoadGate, clearSavedPortfolioChecks } from "../lib/portfolioChange";
import { allowSavedCheckWrite, markSavedChecksCleared, sessionMarkerSnapshot } from "../lib/sessionSync";
import { useLuminaStore } from "../lib/store";
import { safeErrorSummary } from "../lib/safeErrorLog";
import { pageErrorMessage, type PageErrorCode } from "../lib/pageErrors";
import { safeLocalStorage } from "../lib/safeStorage";
import { apiDownload, apiJson } from "../lib/api";
import {
  clearRecentScans,
  formatShieldSafetyCard,
  readRecentScans,
  rememberRecentScan,
  summarizeShieldRisk,
  topShieldFinding,
  trimShieldTarget,
  type RecentScan,
} from "../lib/shieldCard";

function Page({ title, kicker, back = false, children}: { title: string; kicker: string; back?: boolean; children: React.ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-[430px] px-4 py-6 sm:max-w-3xl">
      {back && (
        <Link href="/" className="mb-2 inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 text-sm font-semibold text-[#E2B15A] hover:underline">
          ← Back to Home
        </Link>
      )}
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
  const [error, setError] = useState<PageErrorCode | "">("");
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
      console.error("[Lumina] History load failed:", safeErrorSummary(err));
      setError("HISTORY_LOAD_FAILED");
      setState("error");
    }
  };

  const exportReceipts = async (format: "csv" | "pdf") => {
    try {
      await apiDownload("/intel/receipts", { network: "mainnet", address, format }, format === "csv" ? "lumina-tax.csv" : "lumina-receipts.pdf");
    } catch (err) {
      console.error("[Lumina] History export failed:", safeErrorSummary(err));
      setError("HISTORY_EXPORT_FAILED");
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
        <div role="alert" className="rounded-xl border border-amber-400/30 p-4 text-sm text-amber-200">
          <p>{pageErrorMessage(error)}</p>
          <button type="button" className="mt-2 text-xs font-bold text-[#F0C040]" onClick={load}>Retry</button>
        </div>
      )}
      {state === "empty" && <p className="text-sm text-white/50">Paste a public Pi address to read its payment history. Nothing is custodied here.</p>}
      {sandbox && state === "success" && <p className="text-xs text-white/40">Showing sandbox chain data because the live Horizon feed was unavailable.</p>}
      {rows.map((row) => (
        <div key={row.id} className="rounded-xl border border-white/10 px-3 py-3 text-sm">
          <p className="font-semibold">{row.direction} {row.amount} Pi</p>
          <p className="text-xs text-white/40">{row.createdAt}</p>
        </div>
      ))}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className="min-h-11 rounded-xl border border-white/10 text-xs font-bold" disabled={!inspectAddress(address).ok} onClick={() => void exportReceipts("csv")}>
          Export CSV
        </button>
        <button type="button" className="min-h-11 rounded-xl border border-white/10 text-xs font-bold" disabled={!inspectAddress(address).ok} onClick={() => void exportReceipts("pdf")}>
          Export PDF
        </button>
      </div>
    </Page>
  );
}

export function ShieldPage() {
  const [text, setText] = useState("");
  const [url, setUrl] = useState("");
  const [address, setAddress] = useState("");
  const [findings, setFindings] = useState<{ level: string; message: string }[]>([]);
  const [state, setState] = useState<"empty" | "loading" | "error" | "success">("empty");
  const [error, setError] = useState<PageErrorCode | "">("");
  const [copied, setCopied] = useState(false);
  const [pasteNotice, setPasteNotice] = useState("");
  const [recent, setRecent] = useState<RecentScan[]>([]);
  const [lastTarget, setLastTarget] = useState("");

  const shieldSession = useLuminaStore((s) => s.piSession);
  const shieldIdentity = shieldSession.status === "connected" ? (shieldSession.user?.uid || shieldSession.user?.username || "connected") : "signed-out";

  useEffect(() => {
    // Re-read after sign-out or a user change, which clears the saved recent scans.
    setRecent(readRecentScans(safeLocalStorage));
  }, [shieldIdentity]);

  const run = async (override?: { text?: string; url?: string; address?: string }) => {
    const nextText = override?.text ?? text;
    const nextUrl = override?.url ?? url;
    const nextAddress = override?.address ?? address;
    if (!nextText.trim() && !nextUrl.trim() && !nextAddress.trim()) {
      setFindings([]);
      setError("SHIELD_EMPTY");
      setState("error");
      return;
    }
    setState("loading");
    setCopied(false);
    try {
      const result = await apiJson<{ findings: typeof findings; valid?: boolean }>("/intel/shield", {
        method: "POST",
        body: JSON.stringify({ text: nextText, url: nextUrl, address: nextAddress }),
      });
      const scanFindings = Array.isArray(result?.findings) ? result.findings : [];
      const unrecognized = result.valid === false || scanFindings.some((f) => f.level === "invalid");
      if (unrecognized) {
        setFindings([]);
        setError("SHIELD_UNRECOGNIZED");
        setState("error");
        return;
      }
      const target = [nextText, nextUrl, nextAddress].map((v) => v.trim()).filter(Boolean).join(" ");
      const summary = summarizeShieldRisk(scanFindings);
      setLastTarget(target);
      setFindings(scanFindings);
      setState("success");
      setRecent(
        rememberRecentScan(safeLocalStorage, {
          target,
          risk: summary.risk,
          score: summary.score,
          finding: topShieldFinding(scanFindings),
          at: new Date().toISOString(),
        }),
      );
    } catch (err) {
      console.error("[Lumina] Shield check failed:", safeErrorSummary(err));
      setError("SHIELD_FAILED");
      setState("error");
    }
  };

  const pasteAndScan = async () => {
    setPasteNotice("");
    try {
      if (!navigator.clipboard?.readText) {
        setPasteNotice("Clipboard access isn't available here. Paste into the box, then tap Check with Lumina Shield.");
        return;
      }
      const clip = (await navigator.clipboard.readText()).trim();
      if (!clip) {
        setPasteNotice("The clipboard is empty. Copy a message, wallet address, or link, then tap Paste & Scan.");
        return;
      }
      setText(clip);
      setUrl("");
      setAddress("");
      await run({ text: clip, url: "", address: "" });
    } catch {
      setPasteNotice("Clipboard permission was unavailable. Paste into the box, then tap Check with Lumina Shield.");
    }
  };

  const cardText = () => formatShieldSafetyCard({ target: lastTarget, findings });

  const shareCard = async () => {
    const text = cardText();
    if (typeof navigator.share !== "function") {
      await copyCard();
      return;
    }
    try {
      await navigator.share({ title: "PLU-Lumina Shield Check", text });
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      await copyCard();
    }
  };


  const copyCard = async () => {
    try {
      await navigator.clipboard.writeText(cardText());
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setPasteNotice("Couldn't copy the safety card. You can still download the badge.");
    }
  };

  const downloadBadge = () => {
    const summary = summarizeShieldRisk(findings);
    const canvas = document.createElement("canvas");
    canvas.width = 800;
    canvas.height = 420;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#141910";
    ctx.fillRect(0, 0, 800, 420);
    ctx.fillStyle = "#1C2416";
    ctx.fillRect(24, 24, 752, 372);
    ctx.strokeStyle = "#E2B15A";
    ctx.lineWidth = 3;
    ctx.strokeRect(24, 24, 752, 372);
    ctx.fillStyle = "#E2B15A";
    ctx.font = "700 36px Georgia, serif";
    ctx.fillText("PLU-Lumina Shield", 56, 92);
    ctx.fillStyle = summary.risk === "HIGH" ? "#C4654A" : summary.risk === "MEDIUM" ? "#E2B15A" : "#8FA584";
    ctx.fillRect(56, 118, 180, 44);
    ctx.fillStyle = "#141910";
    ctx.font = "700 22px sans-serif";
    ctx.fillText(summary.risk, 78, 148);
    ctx.fillStyle = "#F6E7C8";
    ctx.font = "700 28px sans-serif";
    ctx.fillText("Score " + summary.score + "/100", 260, 150);
    ctx.font = "22px sans-serif";
    ctx.fillStyle = "#F3EDE1";
    ctx.fillText("Target: " + trimShieldTarget(lastTarget, 48), 56, 214);
    const finding = topShieldFinding(findings);
    ctx.fillText("Top finding: " + (finding.length > 52 ? finding.slice(0, 51) + "…" : finding), 56, 258);
    const now = new Date();
    ctx.fillStyle = "#8FA584";
    ctx.font = "18px sans-serif";
    ctx.fillText(now.toISOString() + " UTC", 56, 318);
    ctx.fillText(now.toLocaleString(), 56, 348);
    const link = document.createElement("a");
    link.download = "plu-lumina-shield-card.png";
    link.href = canvas.toDataURL("image/png");
    link.click();
  };

  const summary = state === "success" ? summarizeShieldRisk(findings) : null;

  return (
    <Page kicker="Lumina Shield" title="Scam checker">
      <label htmlFor="shield-message" className="sr-only">Message, wallet address, URL, or domain to check</label>
      <textarea id="shield-message" aria-label="Message, wallet address, URL, or domain to check" value={text} aria-invalid={state === "error" ? true : undefined} onChange={(e) => { setText(e.target.value); if (state === "error") { setState("empty"); setError(""); } }} placeholder="Paste a message, Pi wallet address (G...), https:// URL, or domain (e.g. example.com)" className="input-lumina min-h-24 w-full rounded-xl px-3 py-2 text-sm" />
      <label htmlFor="shield-url" className="sr-only">https:// URL or domain</label>
      <input id="shield-url" aria-label="https:// URL or domain" value={url} aria-invalid={state === "error" ? true : undefined} onChange={(e) => { setUrl(e.target.value); if (state === "error") { setState("empty"); setError(""); } }} placeholder="https:// URL or domain (e.g. example.com)" className="input-lumina min-h-11 w-full rounded-xl px-3 text-sm" />
      <CopySafeAddress id="shield-address" label="Address they asked you to use" value={address} onChange={setAddress} />
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <button type="button" className="btn-gold-shimmer min-h-11 w-full rounded-xl text-xs font-black uppercase" onClick={() => void run()}>
          Check with Lumina Shield
        </button>
        <button type="button" data-testid="paste-and-scan" className="min-h-11 w-full rounded-xl border border-[#E2B15A]/40 px-3 text-xs font-bold text-[#E2B15A]" onClick={() => void pasteAndScan()}>
          Paste & Scan
        </button>
      </div>
      {pasteNotice && <p role="status" className="text-xs leading-5 text-[#F3EDE1]/80">{pasteNotice}</p>}
      {recent.length > 0 && (
        <div data-testid="recent-scans" className="rounded-xl border border-white/10 p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-bold text-[#F0C040]">Recent Scans</p>
            <button
              type="button"
              className="min-h-11 rounded-xl border border-white/15 px-3 text-xs font-semibold text-[#F6E7C8]"
              onClick={() => {
                clearRecentScans(safeLocalStorage);
                setRecent([]);
              }}
            >
              Clear
            </button>
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {recent.map((scan) => (
              <button
                key={scan.target + scan.at}
                type="button"
                className="min-h-11 max-w-full rounded-full border border-[#E2B15A]/35 px-3 text-left text-xs font-semibold text-[#F6E7C8]"
                onClick={() => {
                  setText(scan.target);
                  setUrl("");
                  setAddress("");
                  void run({ text: scan.target, url: "", address: "" });
                }}
              >
                {trimShieldTarget(scan.target, 28)} · {scan.risk}
              </button>
            ))}
          </div>
        </div>
      )}
      {state === "loading" && <div className="h-20 animate-pulse rounded-xl bg-white/5" />}
      {state === "error" && (
        <div data-state="error" role="alert" className="rounded-xl border border-[#C4654A]/40 bg-[#3A241C] px-3 py-3 text-sm leading-6 text-[#F3EDE1]">
          <p>{pageErrorMessage(error)}</p>
          <button type="button" className="mt-2 min-h-11 rounded-xl border border-[#E2B15A]/40 px-3 text-xs font-semibold text-[#E2B15A]" onClick={() => void run()}>
            {error === "SHIELD_UNRECOGNIZED" || error === "SHIELD_EMPTY" ? "Edit input & check again" : "Retry"}
          </button>
        </div>
      )}
      {state === "empty" && <p className="text-sm text-white/50">Paste a message, Pi wallet address (G...), https:// URL, or domain (e.g. example.com). Shield never asks for a secret key.</p>}
      {state === "success" && summary && (
        <div data-testid="shield-result" className="rounded-2xl border border-[#E2B15A]/30 bg-[#1C2416] p-4">
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#8FA584]">Shield result</p>
          <p className="mt-2 text-lg font-black text-[#F6E7C8]">Risk {summary.risk} · Score {summary.score}/100</p>
          <p className="mt-1 text-xs leading-5 text-[#F3EDE1]/75">Target: {trimShieldTarget(lastTarget, 42)}</p>
          <div className="mt-3 space-y-2">
            {findings.map((finding) => (
              <p key={finding.message} className="rounded-xl border border-white/10 px-3 py-3 text-sm text-white/70">{finding.level}: {finding.message}</p>
            ))}
          </div>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button type="button" data-testid="copy-safety-card" className="min-h-11 rounded-xl bg-[#E2B15A] px-3 text-xs font-bold text-[#141910]" onClick={() => void copyCard()}>
              {copied ? "Copied!" : "Copy Safety Card"}
            </button>
            <button type="button" data-testid="download-badge" className="min-h-11 rounded-xl border border-[#E2B15A]/45 px-3 text-xs font-bold text-[#E2B15A]" onClick={downloadBadge}>
              Download Badge (PNG)
            </button>
            <button type="button" data-testid="share-safety-card" className="min-h-11 rounded-xl border border-[#E2B15A]/45 px-3 text-xs font-bold text-[#E2B15A] sm:col-span-2" onClick={() => void shareCard()}>
              Share
            </button>
          </div>
        </div>
      )}
    </Page>
  );
}

export function WatchtowerPage() {
  const [draft, setDraft] = useState("");
  const [draftError, setDraftError] = useState("");
  const [addresses, setAddresses] = useState<string[]>([]);
  const [lockups, setLockups] = useState<{ id: string; address: string; amount: string; unlockAt: string; status: string }[]>([]);
  const [alerts, setAlerts] = useState<{ id: string; kind: string; amount: string; note: string; address: string }[]>([]);
  const [state, setState] = useState<"empty" | "loading" | "error" | "success">("empty");
  const [error, setError] = useState<PageErrorCode | "">("");
  const [icsState, setIcsState] = useState<"idle" | "done" | "error">("idle");
  const [includeFullAddresses, setIncludeFullAddresses] = useState(false);

  const downloadIcs = () => {
    try {
      const ics = buildUnlockCalendarIcs(lockups, { includeFullAddresses });
      const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "plu-lumina-unlock-calendar.ics";
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 2000);
      setIcsState("done");
    } catch {
      setIcsState("error");
    }
  };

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
      console.error("[Lumina] Watchtower refresh failed:", safeErrorSummary(err));
      setError("WATCHTOWER_FAILED");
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
      {state === "error" && (
        <div role="alert">
          <p className="text-sm text-amber-200">{pageErrorMessage(error)}</p>
          <button type="button" className="mt-2 inline-flex min-h-11 min-w-11 items-center justify-center px-3 text-sm text-amber-200" onClick={load}>Retry</button>
        </div>
      )}
      {state === "success" && (() => {
        const next = findNextUnlock(lockups);
        const exportable = countExportableUnlocks(lockups);
        return (
          <section aria-labelledby="unlock-export-title" data-unlock-export className="rounded-xl border border-white/10 p-3 space-y-2">
            <h2 id="unlock-export-title" className="text-sm font-bold text-[#F0C040]">Never miss an unlock date?</h2>
            <p className="text-sm text-white/60">Add your unlock dates to your phone calendar. Each event reminds you one day before.</p>
            {next ? (
              <p data-next-unlock className="text-sm font-semibold text-white">
                {next.label}: {formatUnlockPi(next.event.amount)} Pi from {shortenAddress(next.event.address)}
              </p>
            ) : (
              <p data-next-unlock="none" className="text-sm text-white/50">No upcoming unlocks on the watched wallets.</p>
            )}
            <label className="flex min-h-11 items-center gap-3 text-sm">
              <input type="checkbox" className="h-5 w-5" checked={includeFullAddresses} onChange={(e) => setIncludeFullAddresses(e.target.checked)} />
              Include full wallet addresses in the file
            </label>
            <button
              type="button"
              data-download-unlock-ics
              className="min-h-11 w-full rounded-xl border border-[#E2B15A]/60 text-sm font-bold disabled:opacity-50"
              disabled={exportable === 0}
              onClick={downloadIcs}
            >
              {exportable === 0 ? "No unlock dates to export" : "Download unlock calendar (.ics)"}
            </button>
            {icsState === "done" && <p role="status" data-ics-status="done" className="text-sm text-emerald-200">Calendar file downloaded. Open it to add the unlocks to your calendar.</p>}
            {icsState === "error" && <p role="alert" data-ics-status="error" className="text-sm text-amber-200">Could not build the calendar file. Try again.</p>}
          </section>
        );
      })()}
      {lockups.map((event) => (
        <div key={event.id} className="rounded-xl border border-white/10 px-3 py-3 text-sm">
          <p>{formatUnlockPi(event.amount)} Pi · {event.status}</p>
          <p className="text-xs text-white/40">Unlock {event.unlockAt}</p>
        </div>
      ))}
      <h2 className="text-sm font-bold text-[#F0C040]">Whale and exchange alerts</h2>
      {alerts.length === 0 && state === "success" && <p className="text-sm text-white/50">No whale or exchange-pattern movements on the watched wallets.</p>}
      {alerts.map((alert) => (
        <div key={alert.id} className="rounded-xl border border-white/10 px-3 py-3 text-sm">
          <p className="font-semibold">{alert.kind} · {alert.amount} Pi</p>
          <p className="text-xs text-white/40">{alert.note}</p>
        </div>
      ))}
    </Page>
  );
}

export function PortfolioPage() {
  const [draft, setDraft] = useState("");
  const [draftError, setDraftError] = useState("");
  const [addresses, setAddresses] = useState<string[]>([]);
  const [data, setData] = useState<{ totalPi: string; totalUsd: number; priceUsd: number; series: { t: string; usd: number }[]; sandbox: boolean; wallets: { address: string; balance: string; usd: number; unreachable?: boolean }[] } | null>(null);
  const [state, setState] = useState<"empty" | "loading" | "error" | "success">("empty");
  const [error, setError] = useState<PageErrorCode | "">("");
  const [hideExact, setHideExact] = useState(true);
  const [snapshotUrl, setSnapshotUrl] = useState<string | null>(null);
  const [snapshotState, setSnapshotState] = useState<"idle" | "ready" | "error">("idle");
  const [snapshotAsOf, setSnapshotAsOf] = useState<Date | null>(null);
  const [shareNote, setShareNote] = useState("");
  const [changeNote, setChangeNote] = useState<string | null>(null);
  const [clearedNote, setClearedNote] = useState("");
  const piSession = useLuminaStore((s) => s.piSession);
  // The gate lives at module level (portfolioLoadGate) so sign-out and Clear saved checks
  // can invalidate a load even after the user has left this page.
  const loadGate = portfolioLoadGate;
  const signedIn = piSession.status === "connected";
  const identity = signedIn ? checkUserId(piSession.user, true) : "signed-out";
  const lastIdentity = useRef(identity);

  useEffect(() => {
    if (lastIdentity.current === identity) return;
    lastIdentity.current = identity;
    // Signing out (or in as someone else) must not let an in-flight load write a saved check back,
    // and must not leave the previous person's balance, wallets, snapshot, or notes on screen.
    loadGate.invalidate();
    setData(null);
    setAddresses([]);
    setDraft("");
    setDraftError("");
    setSnapshotUrl(null);
    setSnapshotState("idle");
    setSnapshotAsOf(null);
    setShareNote("");
    setChangeNote(null);
    setClearedNote("");
    setError("");
    setState("empty");
  }, [identity, loadGate]);

  const loadedData = useRef(data);
  loadedData.current = data;
  useEffect(() => {
    // Another tab cleared saved checks or signed out: drop the comparison line from this screen,
    // and stop showing a loading state for a response that will now be discarded.
    const onRemoteClear = () => {
      setChangeNote(null);
      setState((current) => (current === "loading" ? (loadedData.current ? "success" : "empty") : current));
    };
    window.addEventListener("lumina-saved-checks-cleared", onRemoteClear);
    return () => window.removeEventListener("lumina-saved-checks-cleared", onRemoteClear);
  }, []);

  const walletSetKey = addresses.join("\n");
  const lastWalletSet = useRef(walletSetKey);
  useEffect(() => {
    if (lastWalletSet.current === walletSetKey) return;
    lastWalletSet.current = walletSetKey;
    // A response for the previous wallet set must not replace the screen or the saved check.
    loadGate.invalidate();
    setData(null);
    setSnapshotUrl(null);
    setSnapshotState("idle");
    setSnapshotAsOf(null);
    setShareNote("");
    setChangeNote(null);
    setError("");
    setState("empty");
  }, [walletSetKey, loadGate]);

  const makeSnapshot = (source: NonNullable<typeof data>, hide: boolean, asOf: Date) => {
    try {
      setSnapshotUrl(renderPortfolioSnapshot({ totalPi: source.totalPi, walletCount: source.wallets.length, asOf, hideExactAmounts: hide, sandbox: source.sandbox }));
      setSnapshotState("ready");
    } catch {
      setSnapshotUrl(null);
      setSnapshotState("error");
    }
  };

  const load = async () => {
    const loadId = loadGate.begin();
    // Markers as they were when this load started; a sign-out or clear in any tab changes them.
    const startedMarkers = sessionMarkerSnapshot();
    const requested = addresses;
    const userId = checkUserId(piSession.user, piSession.status === "connected");
    setState("loading");
    setSnapshotState("idle");
    try {
      const result = await apiJson<NonNullable<typeof data>>("/intel/portfolio", {
        method: "POST",
        body: JSON.stringify({ network: "mainnet", addresses: requested }),
      });
      // A newer refresh, a cleared check, or sign-out won the race. Ignore this older response.
      if (!loadGate.isCurrent(loadId)) return;
      const next = { ...result, series: Array.isArray(result?.series) ? result.series : [], wallets: Array.isArray(result?.wallets) ? result.wallets : [] };
      const asOf = new Date();
      const storage = safeLocalStorage;
      // Keyed by the signed-in Pi user and this wallet set; partial loads don't replace the saved check.
      const note = await recordPortfolioCheck(storage, {
        requested,
        userId,
        result: next,
        at: asOf,
        stillCurrent: () => loadGate.isCurrent(loadId) && allowSavedCheckWrite(startedMarkers),
      });
      if (!loadGate.isCurrent(loadId)) return;
      // Another tab signed out or cleared saved checks while this response was being recorded.
      if (!allowSavedCheckWrite(startedMarkers)) return;
      setChangeNote(note);
      setData(next);
      setSnapshotAsOf(asOf);
      setState("success");
      makeSnapshot(next, hideExact, asOf);
    } catch (err) {
      if (!loadGate.isCurrent(loadId)) return;
      // A failed load leaves the saved check as it was.
      setChangeNote(null);
      // Keep technical details (for example "Failed to fetch") out of the UI.
      console.error("[Lumina] Portfolio load failed:", safeErrorSummary(err));
      setError("PORTFOLIO_LOAD_FAILED");
      setState("error");
    }
  };

  const clearSavedChecks = () => {
    loadGate.invalidate();
    // Tell other open tabs, including tabs that are asleep, that saved checks were cleared.
    markSavedChecksCleared();
    const storage = safeLocalStorage;
    clearSavedPortfolioChecks(storage);
    setChangeNote(null);
    setState((current) => (current === "loading" ? (data ? "success" : "empty") : current));
    setClearedNote("Saved checks on this device were cleared. The next refresh starts a new comparison.");
  };

  return (
    <Page kicker="Read-only portfolio" title="Pi valuation" back>
      <CopySafeAddress
        id="port-address"
        label="Add a wallet"
        value={draft}
        error={draftError || null}
        onChange={(value) => {
          setDraft(value);
          if (draftError) setDraftError("");
        }}
      />
      <button
        type="button"
        className="min-h-11 w-full rounded-xl border border-white/10 text-xs font-bold"
        onClick={() => {
          const inspected = inspectAddress(draft);
          if (!inspected.ok) {
            // Keep what the user typed so they can fix it.
            setDraftError(
              inspected.kind === "empty"
                ? "Enter a Pi wallet address before tapping Add wallet."
                : "That isn't a valid Pi wallet address. Check it and try again. Your entry is still in the field above.",
            );
            return;
          }
          setDraftError("");
          setAddresses((list) => (list.includes(inspected.value) ? list : [...list, inspected.value]));
          setDraft("");
        }}
      >
        Add wallet
      </button>
      <button type="button" className="btn-gold-shimmer min-h-11 w-full rounded-xl text-xs font-black uppercase" onClick={load} disabled={addresses.length === 0}>
        Refresh valuation
      </button>
      <button
        type="button"
        data-clear-saved-checks
        className="min-h-11 w-full rounded-xl border border-white/15 text-sm font-bold"
        onClick={clearSavedChecks}
      >
        Clear saved checks
      </button>
      {clearedNote && <p className="text-sm text-white/70" role="status" data-cleared-note>{clearedNote}</p>}
      {state === "empty" && <p className="text-sm text-white/50">Add public addresses to see a read-only Pi balance.</p>}
      {state === "loading" && (
        <div
          className="h-40 animate-pulse rounded-xl bg-white/5"
          aria-busy="true"
          role="status"
          aria-label="Loading your portfolio"
        />
      )}
      {state === "error" && (
        <div role="alert" data-state="error" data-portfolio-error className="rounded-xl border border-[#C4654A]/40 bg-[#3A241C] px-4 py-3 text-[#F3EDE1]">
          <p className="text-sm leading-6">{pageErrorMessage(error || "PORTFOLIO_LOAD_FAILED")}</p>
          <button
            type="button"
            className="mt-3 inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-[#E2B15A]/50 px-4 text-sm font-semibold text-[#E2B15A]"
            onClick={load}
          >
            Retry
          </button>
        </div>
      )}
      {data && (
        <>
          <p className="text-2xl font-black text-gold-gradient">{data.totalPi} Pi</p>
          {changeNote && (
            <p className="text-sm text-[#F0C040]" data-portfolio-change role="status">{changeNote}</p>
          )}
          <p className="text-sm text-white/60">Read-only balance across {data.wallets.length} public wallet{data.wallets.length === 1 ? "" : "s"}.</p>
          {data.sandbox && <p className="text-xs text-white/40">Sandbox price or chain data is in use.</p>}
          <section aria-labelledby="snapshot-title" data-portfolio-snapshot className="rounded-xl border border-white/10 p-3 space-y-3">
            <h2 id="snapshot-title" className="text-sm font-bold text-[#F0C040]">Want to share your portfolio without revealing your balance?</h2>
            <label className="flex min-h-11 items-center gap-3 text-sm">
              <input
                type="checkbox"
                className="h-5 w-5"
                data-hide-exact-amounts
                checked={hideExact}
                onChange={(e) => {
                  const hide = e.target.checked;
                  setHideExact(hide);
                  if (snapshotAsOf) makeSnapshot(data, hide, snapshotAsOf);
                }}
              />
              Hide exact Pi amounts
            </label>
            {snapshotState === "ready" && snapshotUrl && (
              <img src={snapshotUrl} alt={hideExact ? "Portfolio snapshot preview with exact Pi amount hidden" : "Portfolio snapshot preview"} className="mx-auto w-full max-w-[280px] rounded-xl" data-snapshot-preview />
            )}
            {snapshotState === "error" && <p role="alert" className="text-sm text-amber-200">Could not draw the snapshot on this device.</p>}
            <button
              type="button"
              data-share-snapshot
              disabled={snapshotState !== "ready" || !snapshotUrl}
              className="min-h-11 w-full rounded-xl bg-[#F0C040] text-sm font-bold text-black disabled:opacity-50"
              onClick={async () => {
                if (!snapshotUrl) return;
                setShareNote("");
                const outcome = await shareOrDownloadSnapshot(snapshotUrl);
                if (outcome === "shared") setShareNote("Snapshot shared.");
                else if (outcome === "downloaded") setShareNote("Sharing isn't available here, so the snapshot PNG was downloaded instead.");
                else if (outcome === "failed") setShareNote("Could not share or download the snapshot on this device.");
              }}
            >
              Share snapshot
            </button>
            <button
              type="button"
              data-download-snapshot
              disabled={snapshotState !== "ready" || !snapshotUrl}
              className="min-h-11 w-full rounded-xl border border-[#E2B15A]/60 text-sm font-bold disabled:opacity-50"
              onClick={() => {
                if (!snapshotUrl) return;
                downloadSnapshot(snapshotUrl);
              }}
            >
              Download snapshot PNG
            </button>
            {shareNote && <p className="text-xs text-white/70" role="status" data-share-note>{shareNote}</p>}
            <p className="text-xs text-white/60">{SEED_PHRASE_REMINDER} Wallet addresses are never shown on the card.</p>
          </section>
          <p className="text-xs text-white/60" data-trend-label>Pi price trend: percent change since the start of this chart.</p>
          <div className="h-48">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={priceTrendPercent(data.series)}>
                <XAxis dataKey="t" hide />
                <YAxis hide />
                <Tooltip formatter={(value) => [`${Number(value) > 0 ? "+" : ""}${Number(value).toFixed(1)}%`, "Change"]} />
                <Line type="monotone" dataKey="changePct" stroke="#F0C040" dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
    </Page>
  );
}
