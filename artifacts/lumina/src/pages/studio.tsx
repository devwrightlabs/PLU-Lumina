import { useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_CONTRACT,
  isContractFieldEnforced,
  STARTER_TEMPLATES,
  dryRunLaunch,
  encodeAccountAddress,
  generateMintScript,
  generatePiToml,
  inspectAddress,
  scoreTokenSafety,
  validateTokenDraft,
  zipStore,
  type ContractDraft,
  type StudioNetwork,
  type TokenDraft,
} from "@workspace/studio-core";
import { CopySafeAddress } from "../components/CopySafeAddress";
import { apiDownload, apiJson } from "../lib/api";
import { safeErrorSummary } from "../lib/safeErrorLog";
import { pageErrorMessage, type PageErrorCode } from "../lib/pageErrors";
import { useLuminaStore } from "../lib/store";
import { PIONEER_QUICK_STARTS } from "../lib/studioQuickStarts";

type Tab = "wallets" | "token" | "contract" | "progress" | "launch";

const FREEZE_DISCLOSURE = "Freezable: the admin (you) can pause this contract's payouts, claims and minting.";

const EMPTY_TOKEN: TokenDraft = {
  code: "",
  issuerName: "",
  description: "",
  imageUrl: "",
  homeDomain: "",
  supply: "",
};

interface ChatTurn {
  role: "user" | "assistant";
  text: string;
}

interface GuideResponse {
  reply: string;
  token: TokenDraft;
  contract: ContractDraft;
  questions: string[];
  warnings: string[];
  files: Record<string, string> | null;
  explanation: string;
  auditNotes: string[];
}

function demoAddress(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return encodeAccountAddress(bytes);
}

const CHIPS = [
  "Create a rewards token called PIZZA with 1 million supply, mint, and a 30 day lockup",
  "Add a 1% fee and freeze if abuse is detected",
  "Configure a PiRC2 subscription at 10 tokens per month",
  "Audit my current configuration",
];


function StudioCostEstimator() {
  const [studioPi, setStudioPi] = useState<string | null>(null);
  const [rateSource, setRateSource] = useState<string>("");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void apiJson<{ plans?: { id: string; pricePi?: string; displayPricePi?: string }[]; rateSource?: string }>("/billing/plans")
      .then((res) => {
        if (cancelled) return;
        const pack = Array.isArray(res.plans) ? res.plans.find((p) => p.id === "studio_pack") : undefined;
        const amount = pack?.pricePi && Number.isFinite(Number(pack.pricePi)) ? pack.pricePi : null;
        setStudioPi(amount);
        setRateSource(res.rateSource || "");
        setFailed(!amount);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section id="studio-cost-estimator" className="mb-4 rounded-2xl border border-[#E2B15A]/25 p-4">
      <h2 className="text-sm font-bold text-[#F0C040]">Live Pi Deployment & Cost Estimator</h2>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <div className="rounded-xl border border-white/10 p-3">
          <p className="text-xs font-bold text-[#F6E7C8]">Testnet Sandbox</p>
          <p className="mt-1 whitespace-nowrap text-lg font-black text-[#E2B15A]">0 Pi</p>
          <p className="mt-1 text-xs text-white/60">About 2 min</p>
        </div>
        <div className="rounded-xl border border-white/10 p-3">
          <p className="text-xs font-bold text-[#F6E7C8]">Mainnet Contract Studio Pack</p>
          <p data-testid="studio-pack-pi" className="mt-1 whitespace-nowrap text-lg font-black text-[#E2B15A]">
            {studioPi ? "~" + studioPi + " Pi" : failed ? "Live Pi quote unavailable" : "Loading live Pi quote…"}
          </p>
          <p className="mt-1 text-xs text-white/60">About 10–15 min</p>
        </div>
      </div>
      <p className="mt-3 text-xs leading-5 text-[#8FA584]">
        Live-quoted in Pi · Powered by PegPay{rateSource === "fallback" ? " · using the last safe quote" : ""}
      </p>
      <a href="/pro" className="mt-2 inline-flex min-h-11 items-center text-xs font-semibold text-[#E2B15A] underline">
        See Lumina Pro plans
      </a>
    </section>
  );
}

export function StudioPage() {
  const tokenJwt = useLuminaStore((s) => s.piSession.luminaJwt);
  const [network, setNetwork] = useState<StudioNetwork>("testnet");
  const [tab, setTab] = useState<Tab>("token");
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3>(1);
  const [dryRun, setDryRun] = useState<ReturnType<typeof dryRunLaunch> | null>(null);
  const [walletsByNet, setWalletsByNet] = useState({
    testnet: { issuer: "", distributor: "" },
    mainnet: { issuer: "", distributor: "" },
  });
  const [token, setToken] = useState<TokenDraft>(EMPTY_TOKEN);
  const [contract, setContract] = useState<ContractDraft>(DEFAULT_CONTRACT);
  const [draft, setDraft] = useState("");
  const [turns, setTurns] = useState<ChatTurn[]>([
    { role: "assistant", text: "Describe the token or contract in plain English. I will fill the live form and regenerate the contract code from what you said." },
  ]);
  const [guide, setGuide] = useState<GuideResponse | null>(null);
  const [status, setStatus] = useState<"idle" | "loading" | "error" | "success">("idle");
  const [error, setError] = useState<PageErrorCode | "">("");
  const [lastSubmission, setLastSubmission] = useState<{ message: string; body: string } | null>(null);
  const [failedRetry, setFailedRetry] = useState<{ kind: "chat" | "action"; run?: () => Promise<void> } | null>(null);
  const [retrying, setRetrying] = useState(false);
  const chatInFlight = useRef(false);
  const retryInFlight = useRef(false);
  const contractKitRequest = useRef(0);
  const contractKitInFlight = useRef(false);
  const contractKitLastTap = useRef(0);
  const [generatingContract, setGeneratingContract] = useState(false);
  const [toast, setToast] = useState("");
  const [issuerCheck, setIssuerCheck] = useState("");
  const [progress, setProgress] = useState<{ title: string; done: boolean; detail: string }[]>([]);
  const [toml, setToml] = useState<{ id: string; label: string; pass: boolean; fix: string }[]>([]);

  const wallets = walletsByNet[network];
  const canBuild = network === "testnet";
  const issues = validateTokenDraft(token);
  const mintPreview = useMemo(
    () => generateMintScript(network, token, { issuer: wallets.issuer, distributor: wallets.distributor }),
    [network, token, wallets],
  );
  const tomlPreview = useMemo(() => generatePiToml(token, wallets.issuer), [token, wallets.issuer]);
  const liveCode = guide?.files?.["src/lib.rs"] ?? "";
  const trust = scoreTokenSafety(token, contract);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("network") === "mainnet") setNetwork("mainnet");
  }, []);

  const switchNetwork = (next: StudioNetwork) => {
    setNetwork(next);
    const url = new URL(window.location.href);
    url.searchParams.set("network", next);
    window.history.replaceState({}, "", url);
  };

  const showToast = (message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(""), 2800);
  };

  const executeChat = async (submission: { message: string; body: string }, isRetry: boolean) => {
    if (chatInFlight.current) return;
    chatInFlight.current = true;
    if (!isRetry) {
      setTurns((list) => [...list, { role: "user", text: submission.message }]);
      setDraft("");
      setLastSubmission(submission);
    }
    setStatus("loading");
    setError("");
    try {
      const result = await apiJson<GuideResponse>("/studio/architect", {
        method: "POST",
        token: tokenJwt,
        body: submission.body,
      });
      contractKitRequest.current += 1;
      setToken(result.token);
      setContract({ ...DEFAULT_CONTRACT, ...result.contract });
      setGuide(result);
      setTurns((list) => [...list, { role: "assistant", text: result.reply }]);
      setTab("contract");
      setStatus("success");
      setFailedRetry(null);
      showToast("Live form and contract code updated.");
    } catch (err) {
      console.error("[Lumina] Studio Architect request failed:", safeErrorSummary(err));
      setFailedRetry({ kind: "chat" });
      setStatus("error");
      setError("STUDIO_ARCHITECT_FAILED");
    } finally {
      chatInFlight.current = false;
    }
  };

  const generateContract = async (download = false) => {
    const now = Date.now();
    if (contractKitInFlight.current || retryInFlight.current || now - contractKitLastTap.current < 500) return;
    contractKitInFlight.current = true;
    contractKitLastTap.current = now;
    setGeneratingContract(true);
    const requestId = ++contractKitRequest.current;
    const selected = { ...DEFAULT_CONTRACT, ...contract };
    const lockup = selected.lockupDays ?? "none";
    try {
      await runStudioAction(async () => {
        const result = await apiJson<{ files: Record<string, string>; explanation: string }>("/studio/contract-kit", {
          method: "POST",
          body: JSON.stringify({
            network,
            mode: selected.mode,
            name: selected.name,
            rate: selected.rate,
            period: selected.period,
            decimals: selected.decimals,
            mintable: selected.mintable,
            burnable: selected.burnable,
            freezable: selected.freezable,
            vestingDays: selected.vestingDays,
            lockupDays: /^[0-9]+$/.test(lockup) ? Number(lockup) : lockup,
            feeBps: selected.feeBps,
          }),
        });
        if (requestId !== contractKitRequest.current) return;
        setGuide({
          reply: "",
          token,
          contract: selected,
          questions: [],
          warnings: [],
          files: result.files,
          explanation: result.explanation,
          auditNotes: [],
        });
        if (download) {
          const zip = zipStore(result.files);
          const url = URL.createObjectURL(new Blob([new Uint8Array(zip)], { type: "application/zip" }));
          const link = document.createElement("a");
          link.href = url;
          link.download = selected.name + "-contract-kit.zip";
          document.body.appendChild(link);
          link.click();
          link.remove();
          window.setTimeout(() => URL.revokeObjectURL(url), 0);
        } else {
          setTab("contract");
        }
      }, "STUDIO_CONTRACT_KIT_FAILED", "[Lumina] Studio contract kit request failed:");
    } finally {
      contractKitInFlight.current = false;
      setGeneratingContract(false);
    }
  };

  const sendChat = async (message: string) => {
    const text = message.trim();
    if (!text || chatInFlight.current || retryInFlight.current) return;
    await executeChat({
      message: text,
      body: JSON.stringify({
        network,
        mode: "guide",
        message: text,
        token,
        contract,
        history: turns.map((turn) => turn.role + ": " + turn.text).slice(-6),
      }),
    }, false);
  };

  const runStudioAction = async (action: () => Promise<void>, code: PageErrorCode, label: string, isRetry = false): Promise<void> => {
    try {
      await action();
      if (isRetry) {
        setStatus("idle");
        setError("");
        setFailedRetry(null);
      }
    } catch (err) {
      console.error(label, safeErrorSummary(err));
      setFailedRetry({ kind: "action", run: () => runStudioAction(action, code, label, true) });
      setStatus("error");
      setError(code);
    }
  };

  const retry = async () => {
    if (!failedRetry || chatInFlight.current || retryInFlight.current) return;
    if (failedRetry.kind === "chat" && !lastSubmission) return;
    retryInFlight.current = true;
    setRetrying(true);
    try {
      if (failedRetry.kind === "chat" && lastSubmission) {
        await executeChat(lastSubmission, true);
      } else if (failedRetry.run) {
        await failedRetry.run();
      }
    } finally {
      retryInFlight.current = false;
      setRetrying(false);
    }
  };

  return (
    <div className={`mx-auto w-full max-w-[430px] px-4 py-1 sm:max-w-3xl sm:py-6 ${network === "mainnet" ? "mainnet-mode" : ""}`}>
      {network === "mainnet" && (
        <div id="mainnet-banner" className="mb-4 rounded-2xl border border-rose-500/50 bg-rose-950/70 px-4 py-3 text-sm text-rose-100" role="status">
          <p>You're on Mainnet, where Pi is real. Contract Studio is read-only here.</p>
          <button id="btn-back-to-testnet" type="button" className="mt-3 min-h-11 rounded-xl bg-rose-500 px-4 text-xs font-bold text-white" onClick={() => switchNetwork("testnet")}>
            Switch to Testnet
          </button>
        </div>
      )}
      {network !== "mainnet" && <div id="mainnet-banner" hidden />}

      <div className="mb-4 flex items-center justify-between gap-1">
        <div>
          <p className="text-xs font-semibold tracking-[0.15em] text-[#F0C040] uppercase">Contract Studio</p>
          <h1 className="text-3xl font-black text-gold-gradient">Describe it.<br />I'll configure it.</h1>
        </div>
        <div id="network-switch" role="radiogroup" aria-label="Network" className="flex max-w-full shrink-0 rounded-xl border border-white/10 p-0.5 sm:p-1">
          {(["testnet", "mainnet"] as const).map((id) => (
            <button
              key={id}
              type="button"
              role="radio"
              data-net={id}
              aria-checked={network === id}
              className={`min-h-11 rounded-lg px-[3px] text-xs font-bold uppercase sm:px-3 ${network === id ? (id === "mainnet" ? "bg-rose-500 text-white" : "bg-emerald-500 text-black") : "text-white/50"}`}
              onClick={() => switchNetwork(id)}
            >
              {id}
            </button>
          ))}
        </div>
      </div>
      <p id="header-net-host" className="mb-4 text-xs text-white/40">
        {network === "testnet" ? "api.testnet.minepi.com" : "api.mainnet.minepi.com"}
      </p>

      <section className="mb-4 space-y-3">
        <h2 className="text-sm font-bold text-[#F0C040]">One-tap starter templates</h2>
        <div className="flex gap-2 overflow-x-auto pb-1">
          {STARTER_TEMPLATES.map((template) => (
            <button
              key={template.id}
              type="button"
              className="min-h-11 min-w-[180px] shrink-0 rounded-2xl border border-white/10 px-3 py-3 text-left"
              onClick={() => {
                contractKitRequest.current += 1;
                setToken(template.token);
                setContract({ ...DEFAULT_CONTRACT, ...template.contract });
                setGuide(null);
                setDryRun(null);
                setWizardStep(2);
                showToast(`${template.name} loaded with safe defaults.`);
              }}
            >
              <p className="text-xs font-bold text-white">{template.name}</p>
              <p className="mt-1 text-xs text-white/45">{template.blurb}</p>
              {template.contract.freezable && <p className="mt-1 text-xs text-amber-200" data-freeze-disclosure="card">{FREEZE_DISCLOSURE}</p>}
            </button>
          ))}
        </div>
      </section>

      <section className="mb-4 rounded-2xl border border-white/10 p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-bold text-[#F0C040]">3-step launch wizard</h2>
          <p className="text-xs text-white/40">Step {wizardStep} of 3</p>
        </div>
        {wizardStep === 1 && (
          <div className="space-y-3">
            {contract.freezable && <p className="text-xs leading-5 text-amber-200" data-freeze-disclosure="wizard">{FREEZE_DISCLOSURE}</p>}
            <label htmlFor="wizard-name" className="sr-only">Name people will see</label>
            <input id="wizard-name" aria-label="Name people will see" value={token.issuerName} onChange={(e) => setToken((t) => ({ ...t, issuerName: e.target.value }))} placeholder="Name people will see" className="input-lumina min-h-11 w-full rounded-xl px-3 text-sm" />
            <label htmlFor="wizard-ticker" className="sr-only">Ticker, like SHOPPTS</label>
            <input id="wizard-ticker" aria-label="Ticker, like SHOPPTS" value={token.code} onChange={(e) => setToken((t) => ({ ...t, code: e.target.value }))} placeholder="Ticker, like SHOPPTS" className="input-lumina min-h-11 w-full rounded-xl px-3 text-sm" />
            <label htmlFor="wizard-icon" className="sr-only">https:// icon link</label>
            <input id="wizard-icon" aria-label="https:// icon link" value={token.imageUrl} onChange={(e) => setToken((t) => ({ ...t, imageUrl: e.target.value }))} placeholder="https:// icon link" className="input-lumina min-h-11 w-full rounded-xl px-3 text-sm" />
            <button type="button" className="btn-gold-shimmer min-h-11 w-full rounded-xl text-xs font-black uppercase" onClick={() => setWizardStep(2)}>Next: safety switches</button>
          </div>
        )}
        {wizardStep === 2 && (
          <div className="space-y-3">
            {[
              ["Fixed supply", !contract.mintable, () => setContract((c) => ({ ...c, mintable: !c.mintable }))],
              ["Lock creator allocation", Number(contract.lockupDays || "0") > 0, () => setContract((c) => ({ ...c, lockupDays: Number(c.lockupDays || "0") > 0 ? "none" : "90" }))],
              ["No freeze trap", !contract.freezable, () => setContract((c) => ({ ...c, freezable: !c.freezable }))],
            ].filter(([label]) => {
              if (label === "Fixed supply") return isContractFieldEnforced(contract.mode, "mintable");
              if (label === "Lock creator allocation") return isContractFieldEnforced(contract.mode, "lockupDays");
              if (label === "No freeze trap") return isContractFieldEnforced(contract.mode, "freezable");
              return true;
            }).map(([label, on, toggle]) => (
              <button key={String(label)} type="button" className={`flex min-h-11 w-full items-center justify-between rounded-xl px-3 text-sm ${on ? "bg-[#F0C040] text-black" : "border border-white/10 text-white/70"}`} onClick={toggle as () => void}>
                <span>{label as string}</span>
                <span>{on ? "On" : "Off"}</span>
              </button>
            ))}
            {contract.freezable && <p className="text-xs leading-5 text-amber-200" data-freeze-disclosure="wizard">{FREEZE_DISCLOSURE}</p>}
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className="min-h-11 rounded-xl border border-white/10 text-xs font-bold" onClick={() => setWizardStep(1)}>Back</button>
              <button type="button" className="btn-gold-shimmer min-h-11 rounded-xl text-xs font-black uppercase" onClick={() => setWizardStep(3)}>Review and launch</button>
            </div>
          </div>
        )}
        {wizardStep === 3 && (
          <div className="space-y-3">
            <p className="text-sm text-white/70">{token.issuerName || "Unnamed token"} · {token.code || "NOCODE"} · supply {token.supply || "unset"}</p>
            {contract.freezable && <p className="text-xs leading-5 text-amber-200" data-freeze-disclosure="summary">{FREEZE_DISCLOSURE}</p>}
            <p className="text-sm text-white/50">Safety score {trust.score}/100. Dry-run the launch before you spend any Pi.</p>
            <button type="button" className="min-h-11 w-full rounded-xl border border-white/10 text-xs font-bold" onClick={() => setDryRun(dryRunLaunch(token, contract))}>Run sandbox dry run</button>
            <button type="button" className="min-h-11 w-full rounded-xl border border-white/10 text-xs font-bold" onClick={() => setWizardStep(2)}>Back</button>
          </div>
        )}
      </section>

      <section className="mb-4 rounded-2xl border border-white/10 p-4">
        <p className="text-xs font-semibold tracking-widest text-white/40 uppercase">Lumina Shield trust score</p>
        <p className="mt-2 text-3xl font-black text-gold-gradient">{trust.score}<span className="text-base text-white/40">/100</span></p>
        <p className="text-sm text-white/60">{trust.grade} setup</p>
        <ul className="mt-3 space-y-1 text-xs text-white/50">
          {trust.reasons.map((reason) => <li key={reason}>{reason}</li>)}
        </ul>
        <div className="mt-4 rounded-xl border border-[#F0C040]/30 px-3 py-3">
          <p className="text-xs font-bold text-[#F0C040]">Shareable safety badge</p>
          <p className="mt-1 text-sm text-white/70">{trust.badge}</p>
          <button type="button" className="mt-2 min-h-11 text-xs font-bold text-[#F0C040]" onClick={async () => { await navigator.clipboard.writeText(trust.badge); showToast("Safety badge copied."); }}>Copy badge</button>
        </div>
      </section>

      {dryRun && (
        <section className="mb-4 rounded-2xl border border-white/10 p-4">
          <h2 className="text-sm font-bold text-[#F0C040]">Sandbox dry run</h2>
          {contract.freezable && <p className="mt-2 text-xs leading-5 text-amber-200" data-freeze-disclosure="dry-run">{FREEZE_DISCLOSURE}</p>}
          {dryRun.steps.map((step) => (
            <p key={step.title} className="mt-2 text-sm text-white/60">{step.title}: {step.detail}</p>
          ))}
        </section>
      )}

      <section className="mb-4 rounded-2xl border border-white/10 p-4">
        <h2 className="text-sm font-bold text-[#F0C040]">Shareable token launch card</h2>
        <p className="mt-2 text-lg font-black text-white">{token.issuerName || "Your token"} ({token.code || "TICKER"})</p>
        <p className="text-sm text-white/55">{token.description || "Describe the token to fill this card."}</p>
        <p className="mt-2 text-xs text-white/40">Supply {token.supply || "—"} · Shield {trust.score}/100</p>
        {contract.freezable && <p className="mt-2 text-xs leading-5 text-amber-200" data-freeze-disclosure="summary">{FREEZE_DISCLOSURE}</p>}
        <p className="mt-2 text-xs text-white/35">Not endorsed by Pi Network. This card checks setup, not who runs the token.</p>
        <button type="button" className="mt-3 min-h-11 text-xs font-bold text-[#F0C040]" onClick={async () => {
          await navigator.clipboard.writeText(`${token.issuerName} (${token.code}) · supply ${token.supply} · Shield ${trust.score}/100 · Made with PLU-Lumina` + (contract.freezable ? " · " + FREEZE_DISCLOSURE : ""));
          showToast("Launch card copied.");
        }}>Copy launch card</button>
      </section>

      <section id="architect-chat" className="mb-4 flex min-h-[420px] flex-col rounded-2xl border border-[#F0C040]/25 bg-black/20">
        <div className="border-b border-white/10 px-4 py-3">
          <h2 className="text-sm font-bold text-[#F0C040]">AI Contract Architect</h2>
          <p className="text-xs text-white/45">Plain English in. Live form, settings, and contract code update automatically.</p>
        </div>
        <div className="flex gap-2 overflow-x-auto px-3 py-2">
          {CHIPS.map((chip) => (
            <button key={chip} type="button" disabled={status === "loading" || retrying} className="chat-chip min-h-11 shrink-0 rounded-full border border-white/10 px-3 text-xs text-white/70" onClick={() => sendChat(chip)}>
              {chip}
            </button>
          ))}
        </div>
        <div id="chat-messages" className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
          {turns.map((turn, index) => (
            <div key={`${turn.role}-${index}`} className={`max-w-[92%] rounded-2xl px-3 py-2 text-sm ${turn.role === "user" ? "ml-auto bg-[#F0C040] text-black" : "bg-white/5 text-white/80"}`}>
              {turn.text}
            </div>
          ))}
          {status === "loading" && <div className="h-16 animate-pulse rounded-xl bg-white/5" aria-busy="true" />}
          {(Array.isArray(guide?.questions) ? guide.questions : []).map((question) => (
            <p key={question} className="text-xs text-white/50">{question}</p>
          ))}
        </div>
        <form
          id="chat-form"
          className="flex gap-2 border-t border-white/10 p-3"
          onSubmit={(event) => {
            event.preventDefault();
            void sendChat(draft);
          }}
        >
          <label htmlFor="chat-input" className="sr-only">Describe the token to configure</label>
          <input
            id="chat-input"
            aria-label="Describe the token to configure"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={contract.mode === "subscription" ? "Describe the subscription amount and billing period" : "Describe supply, mint, freeze, lockup, or fees"}
            className="input-lumina min-h-11 flex-1 rounded-xl px-3 text-sm"
          />
          <button type="submit" disabled={status === "loading" || retrying} className="btn-gold-shimmer min-h-11 rounded-xl px-4 text-xs font-black uppercase">
            Send
          </button>
        </form>
      </section>

      {(status === "error" || retrying) && (
        <div role={retrying ? "status" : "alert"} aria-busy={retrying} className="mb-4 rounded-xl border border-amber-400/30 px-4 py-3 text-sm text-amber-200">
          <p>{retrying ? "Retrying…" : pageErrorMessage(error)}</p>
          <button type="button" className="mt-2 inline-flex min-h-11 min-w-11 items-center justify-center px-3 text-xs font-bold text-[#F0C040]" disabled={retrying} onClick={() => void retry()}>
            {retrying ? "Retrying…" : "Retry"}
          </button>
        </div>
      )}

      <nav className="mb-4 flex gap-2 overflow-x-auto pb-1" aria-label="Studio sections">
        {([["token", "Form"], ["contract", "Code"], ["wallets", "Wallets"], ["progress", "Progress"], ["launch", "Launch"]] as const).map(([id, label]) => (
          <button key={id} type="button" data-tab={id} className={`min-h-11 shrink-0 rounded-xl px-3 text-xs font-semibold ${tab === id ? "bg-[#F0C040] text-black" : "border border-white/10 text-white/60"}`} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </nav>

      {tab === "token" && (
        <section className="space-y-4 rounded-2xl border border-white/10 p-4">
          {([["code", "Token code"], ["issuerName", "Issuer name"], ["supply", "Supply"], ["homeDomain", "Home domain"], ["imageUrl", "Icon URL"]] as const).map(([field, label]) => (
            <label key={field} className="block space-y-2">
              <span className="text-xs font-semibold tracking-widest text-white/50 uppercase">{label}</span>
              <input value={token[field]} onChange={(e) => setToken((t) => ({ ...t, [field]: e.target.value }))} className="input-lumina min-h-11 w-full rounded-xl px-3 text-sm" />
            </label>
          ))}
          <label className="block space-y-2">
            <span className="text-xs font-semibold tracking-widest text-white/50 uppercase">Description</span>
            <textarea id="tok-desc" value={token.description} onChange={(e) => setToken((t) => ({ ...t, description: e.target.value }))} className="input-lumina min-h-24 w-full rounded-xl px-3 py-2 text-sm" />
          </label>
          <div className="grid grid-cols-2 gap-3">
            {isContractFieldEnforced(contract.mode, "feeBps") && (
            <label className="space-y-2 text-xs text-white/50">Fee bps
              <input value={contract.feeBps ?? "0"} onChange={(e) => setContract((c) => ({ ...c, feeBps: e.target.value }))} className="input-lumina min-h-11 w-full rounded-xl px-3 text-sm text-white" />
            </label>
            )}
            {isContractFieldEnforced(contract.mode, "lockupDays") && (
            <label className="space-y-2 text-xs text-white/50">Lockup days
              <input value={contract.lockupDays ?? "none"} onChange={(e) => setContract((c) => ({ ...c, lockupDays: e.target.value }))} className="input-lumina min-h-11 w-full rounded-xl px-3 text-sm text-white" />
            </label>
            )}
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            {(["mintable", "burnable", "freezable"] as const).filter((flag) => isContractFieldEnforced(contract.mode, flag)).map((flag) => (
              <button key={flag} type="button" className={`min-h-11 rounded-xl px-3 font-bold ${contract[flag] ? "bg-[#F0C040] text-black" : "border border-white/10 text-white/60"}`} onClick={() => setContract((c) => ({ ...c, [flag]: !c[flag] }))}>
                {flag}
              </button>
            ))}
          </div>
          {contract.freezable && <p className="text-xs leading-5 text-amber-200" data-freeze-disclosure="form">{FREEZE_DISCLOSURE}</p>}
          {issues.length > 0 && token.code !== "" && <p className="text-xs text-amber-300">{issues[0]?.message}</p>}
          <pre id="code-pi-toml" className="max-h-40 overflow-auto rounded-xl bg-black/40 p-3 text-xs text-white/70">{tomlPreview}</pre>
        </section>
      )}

      {tab === "contract" && (
        <section className="space-y-4 rounded-2xl border border-white/10 p-4">
          <p className="text-sm text-white/60">{guide?.explanation || "Experimental Soroban contracts for Testnet. Unaudited. PLU-Lumina never deploys for you."}</p>
          {(Array.isArray(guide?.auditNotes) ? guide.auditNotes : []).map((note) => <p key={note} className="text-xs text-white/50">{note}</p>)}
          {contract.freezable && <p className="text-xs leading-5 text-amber-200" data-freeze-disclosure="summary">{FREEZE_DISCLOSURE}</p>}
          <pre className="max-h-80 overflow-auto rounded-xl bg-black/40 p-3 text-xs text-white/70">{liveCode || "Send a description in the chat to generate contract code."}</pre>
        </section>
      )}

      {tab === "wallets" && (
        <section className="space-y-4 rounded-2xl border border-white/10 p-4">
          <CopySafeAddress id="issuer-pub" label="Issuer" value={wallets.issuer} otherValue={wallets.distributor} onChange={(issuer) => setWalletsByNet((s) => ({ ...s, [network]: { ...s[network], issuer } }))} />
          <CopySafeAddress id="dist-pub" label="Distributor" value={wallets.distributor} otherValue={wallets.issuer} onChange={(distributor) => setWalletsByNet((s) => ({ ...s, [network]: { ...s[network], distributor } }))} />
          <p id="issuer-balance" className="text-xs text-white/50">{issuerCheck || "Check a wallet after the address passes."}</p>
          <div className="flex flex-wrap gap-2">
            <button id="btn-verify-issuer" type="button" className="min-h-11 rounded-xl border border-white/10 px-4 text-xs font-bold" onClick={async () => {
              await runStudioAction(async () => {
                const result = await apiJson<{ message: string }>("/studio/horizon/account", { method: "POST", body: JSON.stringify({ network, address: wallets.issuer }) });
                setIssuerCheck(result.message);
              }, "STUDIO_ISSUER_FAILED", "[Lumina] Studio issuer check failed:");
            }}>Check Issuer</button>
            <button id="btn-verify-dist" type="button" className="min-h-11 rounded-xl border border-white/10 px-4 text-xs font-bold" onClick={async () => {
              await runStudioAction(async () => {
                const result = await apiJson<{ message: string }>("/studio/horizon/account", { method: "POST", body: JSON.stringify({ network, address: wallets.distributor }) });
                showToast(result.message);
              }, "STUDIO_DISTRIBUTOR_FAILED", "[Lumina] Studio distributor check failed:");
            }}>Check Distributor</button>
            <button id="btn-demo-keypairs" type="button" disabled={!canBuild} className="min-h-11 rounded-xl border border-white/10 px-4 text-xs font-bold disabled:opacity-40" onClick={() => setWalletsByNet((s) => ({ ...s, testnet: { issuer: s.testnet.issuer || demoAddress(), distributor: s.testnet.distributor || demoAddress() } }))}>Fill demo addresses</button>
          </div>
          <pre id="code-mint-js" className="max-h-48 overflow-auto rounded-xl bg-black/40 p-3 text-xs text-white/70">{mintPreview}</pre>
        </section>
      )}

      {tab === "progress" && (
        <section className="space-y-4 rounded-2xl border border-white/10 p-4">
          <button id="btn-run-pipeline" type="button" disabled={!canBuild} className="min-h-11 w-full rounded-xl border border-white/10 text-xs font-bold disabled:opacity-40" onClick={async () => {
            await runStudioAction(async () => {
              const result = await apiJson<{ steps: { title: string; done: boolean; detail: string }[] }>("/studio/progress", { method: "POST", body: JSON.stringify({ network, code: token.code, issuer: wallets.issuer, distributor: wallets.distributor, homeDomain: token.homeDomain }) });
              setProgress(Array.isArray(result?.steps) ? result.steps : []);
            }, "STUDIO_PROGRESS_FAILED", "[Lumina] Studio progress check failed:");
          }}>Check progress</button>
          <div id="pipeline-steps" className="space-y-2">
            {(progress.length ? progress : [{ title: "Waiting for the chain. Run mint-token.js, then come back.", done: false, detail: "" }]).map((step) => (
              <div key={step.title} className="rounded-xl border border-white/10 px-3 py-3 text-sm">
                <p className="font-semibold">{step.done ? "READY" : "Waiting"} · {step.title}</p>
                <p className="text-xs text-white/40">{step.detail}</p>
              </div>
            ))}
          </div>
          <button type="button" className="min-h-11 w-full rounded-xl border border-white/10 text-xs font-bold" onClick={async () => {
            await runStudioAction(async () => {
              const result = await apiJson<{ results: { id: string; label: string; pass: boolean; fix: string }[] }>("/studio/check", { method: "POST", body: JSON.stringify({ domain: token.homeDomain, code: token.code, issuer: wallets.issuer }) });
              setToml(Array.isArray(result?.results) ? result.results : []);
            }, "STUDIO_TOML_FAILED", "[Lumina] Studio pi.toml check failed:");
          }}>Check pi.toml</button>
          {toml.map((item) => <p key={item.id} className="text-xs text-white/60">{item.pass ? "Pass" : "Fix"} · {item.label}. {item.fix}</p>)}
        </section>
      )}

      {tab === "launch" && (
        <section className="space-y-4 rounded-2xl border border-white/10 p-4">
          {!inspectAddress(wallets.issuer).ok || !inspectAddress(wallets.distributor).ok ? (
            <p className="text-sm text-white/60">Add both wallet addresses to download the run kit.</p>
          ) : (
            <p className="text-sm text-white/60">Download mint-token.js, .env.example, pi.toml, and RUN.md. Secret keys stay on your computer.</p>
          )}
          {contract.freezable && <p className="text-xs leading-5 text-amber-200" data-freeze-disclosure="summary">{FREEZE_DISCLOSURE}</p>}
          <button id="btn-export-bundle" type="button" disabled={!canBuild} className="btn-gold-shimmer min-h-11 w-full rounded-xl text-xs font-black uppercase disabled:opacity-40" onClick={async () => {
            await runStudioAction(async () => {
              await apiDownload("/studio/run-kit", { network, token, issuer: wallets.issuer, distributor: wallets.distributor }, (token.code || "token") + "-run-kit.zip");
              showToast("Run kit downloaded.");
            }, "STUDIO_DOWNLOAD_FAILED", "[Lumina] Studio run kit download failed:");
          }}>Download run kit</button>
          <button id="btn-generate-utility-token" type="button" disabled={!canBuild} className="min-h-11 w-full rounded-xl border border-[#F0C040]/40 text-xs font-bold text-[#F0C040] disabled:opacity-40" onClick={() => sendChat(CHIPS[0]!)}>Generate from the example description</button>
        </section>
      )}


      <section id="pioneer-quick-starts" className="mb-4 rounded-2xl border border-white/10 p-4">
        <h2 className="text-sm font-bold text-[#F0C040]">Pioneer Quick-Start Templates</h2>
        <p className="mt-1 text-xs leading-5 text-white/55">One tap fills the launch wizard with a ready draft.</p>
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {PIONEER_QUICK_STARTS.map((template) => (
            <button
              key={template.id}
              type="button"
              data-quick-start={template.id}
              className="min-h-11 rounded-xl border border-[#E2B15A]/35 px-3 py-2 text-left"
              onClick={() => {
                contractKitRequest.current += 1;
                setToken(template.token);
                setContract({ ...DEFAULT_CONTRACT, ...template.contract });
                setGuide(null);
                setDryRun(null);
                setWizardStep(1);
                showToast(template.name + " loaded into the wizard.");
              }}
            >
              <span className="block text-xs font-bold text-[#F6E7C8]">{template.name}</span>
              <span className="mt-1 block text-xs leading-5 text-white/55">{template.blurb}</span>
              {template.id === "community-time-lock" && (
                <span className="mt-1 block text-xs leading-5 text-white/70">{template.token.description}</span>
              )}
              {template.contract.freezable && (
                <span className="mt-1 block text-xs leading-5 text-amber-200" data-freeze-disclosure="card">{FREEZE_DISCLOSURE}</span>
              )}
            </button>
          ))}
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button id="btn-generate-contract-kit" type="button" disabled={!canBuild || generatingContract} onClick={() => void generateContract(false)} className="min-h-11 rounded-xl border border-[#F0C040]/40 text-xs font-bold text-[#F0C040] disabled:opacity-40">Generate contract</button>
          <button id="btn-download-contract-kit" type="button" disabled={!canBuild || generatingContract} onClick={() => void generateContract(true)} className="min-h-11 rounded-xl border border-white/10 text-xs font-bold disabled:opacity-40">Download contract</button>
        </div>
      </section>

      <section id="contract-xray" className="mb-4 rounded-2xl border border-white/10 p-4">
        <h2 className="text-sm font-bold text-[#F0C040]">Contract X-Ray</h2>
        <p className="mt-1 text-xs leading-5 text-white/55">Plain-English view of the powers in this draft. This is a setup check, not an endorsement.</p>
        <ul className="mt-3 flex flex-wrap gap-2">
          {[
            { field: "mintable" as const, label: contract.mintable ? "Issuer can mint more" : "Supply is fixed", tone: contract.mintable ? "amber" : "green" },
            { field: "burnable" as const, label: contract.burnable ? "Tokens can be burned" : "Burn is off", tone: "green" },
            { field: "freezable" as const, label: contract.freezable ? FREEZE_DISCLOSURE : "Freeze is off", tone: contract.freezable ? "amber" : "green" },
            { field: "lockupDays" as const, label: Number(contract.lockupDays || 0) > 0 ? "Lockup " + contract.lockupDays + " days" : "No lockup", tone: "green" },
            { field: "vestingDays" as const, label: Number(contract.vestingDays || 0) > 0 ? "Vesting " + contract.vestingDays + " days" : "No vesting", tone: "green" },
          ].filter((pill) => isContractFieldEnforced(contract.mode, pill.field)).map((pill) => (
            <li
              key={pill.label}
              className={"rounded-full border px-3 py-2 text-xs font-semibold " + (pill.tone === "amber" ? "border-[#E2B15A]/50 text-[#E2B15A]" : "border-[#8FA584]/50 text-[#D7E4D2]")}
            >
              {pill.label}
            </li>
          ))}
        </ul>
        {contract.freezable && <p className="mt-3 text-xs leading-5 text-amber-200" data-freeze-disclosure="summary">{FREEZE_DISCLOSURE}</p>}
      </section>

      <StudioCostEstimator />

      {toast && (
        <div className="fixed bottom-24 left-1/2 z-50 w-[min(100%-32px,398px)] -translate-x-1/2 rounded-xl border border-emerald-400/30 bg-emerald-950/90 px-4 py-3 text-sm text-emerald-100">{toast}</div>
      )}
    </div>
  );
}
