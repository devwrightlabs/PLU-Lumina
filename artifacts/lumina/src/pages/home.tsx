import { useEffect, useState } from "react";
import { Link } from "wouter";
import { PiConnectButton } from "../components/PiConnectButton";
import { MarkPortfolio, MarkReceipt, MarkShield, MarkStudio, MarkTower } from "../components/marks";
import { PI_BROWSER_GUIDANCE, usePiSDK } from "../lib/usePiSDK";
import { useLuminaStore } from "../lib/store";

const HIGHLIGHTS = [
  { id: "studio", label: "Studio", note: "Draft a Testnet token here. You run the files. Nothing is sent for you." },
  { id: "shield", label: "Shield", note: "Check a message, link, or address before you trust it." },
  { id: "watchtower", label: "Watchtower", note: "Public unlock dates only. There is no deposit and no vault." },
  { id: "history", label: "Receipts", note: "Read public payments and export a receipt you keep." },
  { id: "portfolio", label: "Portfolio", note: "A read-only balance and USD estimate. Pi stays in your wallet." },
] as const;

const CARDS = [
  {
    id: "studio",
    href: "/studio",
    title: "Contract Studio",
    body: "Generate, check, and rehearse a Pi Testnet token and experimental contract files.",
    icon: MarkStudio,
  },
  {
    id: "shield",
    href: "/shield",
    title: "Lumina Shield",
    body: "Check messages, links, and addresses for common Pi scam patterns.",
    icon: MarkShield,
  },
  {
    id: "watchtower",
    href: "/watchtower",
    title: "Lockup Watchtower",
    body: "Watch several public wallets for unlock dates and large movements.",
    icon: MarkTower,
  },
  {
    id: "history",
    href: "/history",
    title: "History & Receipts",
    body: "Read public Pi payments and export a CSV or PDF receipt.",
    icon: MarkReceipt,
  },
  {
    id: "portfolio",
    href: "/portfolio",
    title: "Portfolio",
    body: "Read-only Pi balances with a USD estimate and price chart.",
    icon: MarkPortfolio,
  },
] as const;

function SessionPanel() {
  const { connectWallet } = usePiSDK();
  const { piSession } = useLuminaStore();

  if (piSession.status === "connecting") {
    return (
      <div data-state="loading" aria-busy="true" aria-live="polite" className="space-y-2 rounded-2xl border border-[#E2B15A]/15 bg-[#1C2416]/80 p-4">
        <div className="skeleton-bar h-4 w-2/3" />
        <div className="skeleton-bar h-4 w-full" />
        <div className="skeleton-bar h-8 w-1/2" />
        <p className="text-xs text-[#F3EDE1]/50">Waiting for the Pi Browser…</p>
      </div>
    );
  }

  if (piSession.status === "error") {
    return (
      <div data-state="error" role="alert" className="rounded-2xl border border-[#C4654A]/40 bg-[#3A241C] p-4 text-[#F3EDE1]">
        <p className="text-sm leading-6">{piSession.message || PI_BROWSER_GUIDANCE}</p>
        <button type="button" onClick={() => void connectWallet()} className="mt-4 min-h-12 rounded-2xl border border-[#E2B15A]/40 px-4 text-sm font-semibold text-[#E2B15A]">
          Retry
        </button>
      </div>
    );
  }

  if (piSession.status === "connected") {
    return (
      <p data-state="success" className="rounded-2xl border border-[#8FA584]/25 bg-[#1C2416] px-4 py-4 text-sm leading-6 text-[#D7E4D2]">
        Signed in as {piSession.user?.username ?? "your Pi account"}. Tools stay read-only, and your passphrase never leaves your device.
      </p>
    );
  }

  return (
    <p data-state="empty" className="rounded-2xl border border-[#F3EDE1]/10 bg-[#1C2416]/70 px-4 py-4 text-sm leading-6 text-[#F3EDE1]/70">
      No Pi session yet. Open any tool in one tap. Sign in only shares your Pi username.
    </p>
  );
}

export function HomePage() {
  const { piSession } = useLuminaStore();
  const [active, setActive] = useState<(typeof HIGHLIGHTS)[number]["id"]>("shield");
  const [toast, setToast] = useState("");
  const highlight = HIGHLIGHTS.find((item) => item.id === active) ?? HIGHLIGHTS[1];

  useEffect(() => {
    if (piSession.status !== "connected") return;
    setToast(`Signed in as ${piSession.user?.username ?? "your Pi account"}. Your passphrase stays on your device.`);
    const timer = window.setTimeout(() => setToast(""), 3200);
    return () => window.clearTimeout(timer);
  }, [piSession.status, piSession.user?.username]);

  return (
    <div className="home-field relative mx-auto w-full max-w-[430px] overflow-x-clip px-4 pt-8 pb-[calc(224px+env(safe-area-inset-bottom))] sm:max-w-5xl sm:px-8 sm:pb-8">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-80 overflow-hidden" aria-hidden="true">
        <div className="absolute -top-16 right-0 h-56 w-56 rounded-full bg-[#C48A3A]/20 blur-3xl" />
        <div className="absolute top-16 -left-8 h-48 w-48 rounded-full bg-[#6E8F62]/25 blur-3xl" />
      </div>

      <div className="relative sm:grid sm:grid-cols-2 sm:items-start sm:gap-8">
        <section className="min-w-0">
          <p className="flex items-center gap-2 text-xs font-semibold tracking-[0.08em] text-[#8FA584] uppercase">
            <span className="live-dot" aria-hidden="true" />
            Pi chain · read only
          </p>
          <h1 className="mt-4 font-serif text-[32px] leading-[40px] font-semibold text-[#F6E7C8]">
            Pi On-Chain Intelligence, Shield & Contract Studio
          </h1>
          <p className="mt-4 text-base leading-6 text-[#F3EDE1]/75">
            100% non-custodial. Never asks for your passphrase.
          </p>

          <div className="mt-6" role="group" aria-label="Live highlights">
            <div className="highlight-strip">
              {HIGHLIGHTS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active === item.id}
                  onClick={() => setActive(item.id)}
                  className={`highlight-chip ${active === item.id ? "highlight-chip-active" : ""}`}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <p className="mt-2 min-h-12 text-sm leading-6 text-[#F3EDE1]/70">{highlight.note}</p>
          </div>

          <div className="mt-4 hidden sm:block">
            <SessionPanel />
          </div>

          <div className="mt-6 hidden sm:block">
            <PiConnectButton placement="thumb" />
          </div>
        </section>

        <section className="mt-8 min-w-0 sm:mt-0" aria-label="Tools">
          <h2 className="text-xs font-semibold tracking-[0.08em] text-[#E2B15A] uppercase">Jump in</h2>
          <ul className="mt-4 space-y-4">
            {CARDS.map((card) => {
              const Icon = card.icon;
              return (
                <li key={card.href}>
                  <Link
                    href={card.href}
                    data-active={active === card.id ? "true" : "false"}
                    className="module-card"
                  >
                    <span className="module-mark">
                      <Icon className="h-8 w-8" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-base font-semibold text-[#F6E7C8]">{card.title}</span>
                      <span className="mt-2 block text-sm leading-6 text-[#F3EDE1]/65">{card.body}</span>
                    </span>
                    <span aria-hidden="true" className="text-[#E2B15A]">›</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      </div>

      <div className="relative mt-6 sm:hidden">
        <SessionPanel />
      </div>

      {piSession.status !== "connected" && (
        <div
          className="fixed inset-x-0 z-40 sm:hidden"
          style={{
            bottom: "calc(80px + env(safe-area-inset-bottom))",
            paddingLeft: "max(16px, env(safe-area-inset-left))",
            paddingRight: "max(16px, env(safe-area-inset-right))",
          }}
        >
          <div className="mx-auto w-full max-w-[430px]">
            {piSession.status === "connecting" && (
              <p className="mb-2 rounded-2xl border border-[#E2B15A]/20 bg-[#1C2416]/95 px-4 py-2 text-sm text-[#F3EDE1]/80">Waiting for the Pi Browser…</p>
            )}
            {piSession.status === "error" && (
              <p role="alert" className="mb-2 rounded-2xl border border-[#C4654A]/40 bg-[#3A241C]/95 px-4 py-2 text-sm leading-6 text-[#F3EDE1]">
                {piSession.message || PI_BROWSER_GUIDANCE}
              </p>
            )}
            <PiConnectButton placement="thumb" />
          </div>
        </div>
      )}

      {toast && (
        <div
          role="status"
          data-state="success"
          className="home-toast fixed left-1/2 z-50 w-[min(100%-32px,398px)] -translate-x-1/2 rounded-2xl border border-[#8FA584]/40 bg-[#243226] px-4 py-4 text-sm leading-6 text-[#E7F2E3] shadow-lg"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
