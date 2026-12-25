import { useEffect, useState } from "react";
import { Link } from "wouter";
import { PiConnectButton } from "../components/PiConnectButton";
import {
  MarkPortfolio,
  MarkReceipt,
  MarkShield,
  MarkSpark,
  MarkStudio,
  MarkSupport,
  MarkTower,
} from "../components/marks";
import { PI_BROWSER_GUIDANCE, usePiSDK } from "../lib/usePiSDK";
import { useLuminaStore } from "../lib/store";

const HIGHLIGHTS = [
  { id: "shield", label: "Shield", note: "Paste any suspicious link, message, or G… wallet before you trust it." },
  { id: "studio", label: "Studio", note: "Draft a clean Pi Testnet token or Soroban contract you run on your own device." },
  { id: "watchtower", label: "Watchtower", note: "Track public unlock dates and large moves — read-only, zero custody." },
  { id: "history", label: "Receipts", note: "Read public payments and export a clean CSV or PDF receipt in one tap." },
  { id: "portfolio", label: "Portfolio", note: "Check public Pi balances with an indicative USD view while Pi stays in your wallet." },
] as const;

const CARDS = [
  {
    id: "shield",
    href: "/shield",
    title: "Lumina Shield",
    body: "Spot phishing links, fake giveaways, and risky Pi addresses before you tap.",
    cta: "Scan now",
    icon: MarkShield,
  },
  {
    id: "studio",
    href: "/studio",
    title: "Contract Studio",
    body: "Draft, verify, and rehearse Pi Testnet tokens and experimental Soroban contracts.",
    cta: "Open studio",
    icon: MarkStudio,
  },
  {
    id: "watchtower",
    href: "/watchtower",
    title: "Lockup Watchtower",
    body: "Monitor public Pi wallets for unlock windows and large movements.",
    cta: "Watch wallet",
    icon: MarkTower,
  },
  {
    id: "history",
    href: "/history",
    title: "History & Receipts",
    body: "Inspect public Pi payments and export a clean CSV or PDF receipt.",
    cta: "View receipts",
    icon: MarkReceipt,
  },
  {
    id: "portfolio",
    href: "/portfolio",
    title: "Portfolio",
    body: "Read-only public Pi balances with indicative USD tracking.",
    cta: "Check balance",
    icon: MarkPortfolio,
  },
] as const;

const NEXT_STEPS = [
  {
    href: "/shield",
    badge: "Quick check",
    label: "Got a link or wallet? Scan it in 5 seconds",
    icon: MarkShield,
  },
  {
    href: "/support",
    badge: "Community",
    label: "Vote on features or report a bug in Support Hub",
    icon: MarkSupport,
  },
  {
    href: "/pro",
    badge: "Add-ons",
    label: "See Lumina Pro & Studio Pack (non-custodial)",
    icon: MarkSpark,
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
      <div data-state="success" className="rounded-2xl border border-[#8FA584]/25 bg-[#1C2416] p-4 text-sm leading-6 text-[#D7E4D2]">
        <p>
          Signed in as <span className="font-semibold text-[#F6E7C8]">{piSession.user?.username ?? "your Pi account"}</span>. Tools stay 100% read-only and your passphrase never leaves your device.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Link href="/shield" className="inline-flex min-h-10 items-center rounded-xl border border-[#E2B15A]/30 bg-[#E2B15A]/10 px-3 text-xs font-semibold text-[#E2B15A]">
            Run Shield Scan →
          </Link>
          <Link href="/support" className="inline-flex min-h-10 items-center rounded-xl border border-[#F3EDE1]/15 px-3 text-xs font-semibold text-[#F3EDE1]/80">
            My Support Tickets →
          </Link>
        </div>
      </div>
    );
  }

  return (
    <p data-state="empty" className="rounded-2xl border border-[#F3EDE1]/10 bg-[#1C2416]/70 px-4 py-4 text-sm leading-6 text-[#F3EDE1]/70">
      No Pi session yet. Try any tool immediately in one tap — signing in with Pi saves your Studio projects and private support tickets.
    </p>
  );
}

export function HomePage() {
  const { piSession } = useLuminaStore();
  const [active, setActive] = useState<(typeof HIGHLIGHTS)[number]["id"]>("shield");
  const [toast, setToast] = useState("");
  const highlight = HIGHLIGHTS.find((item) => item.id === active) ?? HIGHLIGHTS[0];

  useEffect(() => {
    if (piSession.status !== "connected") return;
    setToast(`Signed in as ${piSession.user?.username ?? "your Pi account"}. Your passphrase stays on your device.`);
    const timer = window.setTimeout(() => setToast(""), 3200);
    return () => window.clearTimeout(timer);
  }, [piSession.status, piSession.user?.username]);

  return (
    <div className="home-field relative mx-auto w-full max-w-[430px] overflow-x-clip px-4 pt-8 pb-[calc(180px+env(safe-area-inset-bottom))] sm:max-w-5xl sm:px-8 sm:pb-12">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-80 overflow-hidden" aria-hidden="true">
        <div className="absolute -top-16 right-0 h-56 w-56 rounded-full bg-[#C48A3A]/20 blur-3xl" />
        <div className="absolute top-16 -left-8 h-48 w-48 rounded-full bg-[#6E8F62]/25 blur-3xl" />
      </div>

      <div className="relative sm:grid sm:grid-cols-2 sm:items-start sm:gap-8">
        <section className="min-w-0">
          <p className="flex items-center gap-2 text-xs font-semibold tracking-[0.08em] text-[#8FA584] uppercase">
            <span className="live-dot" aria-hidden="true" />
            Non-custodial · Read-only safety
          </p>
          <h1 className="mt-4 font-serif text-[32px] leading-[40px] font-semibold text-[#F6E7C8]">
            Don&apos;t trust a Pi token or contract blind.
          </h1>
          <p className="mt-4 text-base leading-6 text-[#F3EDE1]/75">
            Verify wallets, scan suspicious links, and draft clean Testnet contracts in seconds. 100% non-custodial — never asks for your passphrase.
          </p>

          <div className="mt-6 flex flex-wrap gap-3">
            <Link
              href="/shield"
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-[#E2B15A] px-5 text-sm font-semibold text-[#141910] transition hover:bg-[#ECC377]"
            >
              Scan a Link or Address →
            </Link>
            <Link
              href="/studio"
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl border border-[#E2B15A]/35 bg-[#1C2416]/85 px-5 text-sm font-semibold text-[#F6E7C8] transition hover:border-[#E2B15A]/65"
            >
              Draft Testnet Token
            </Link>
          </div>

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
          <h2 className="text-xs font-semibold tracking-[0.08em] text-[#E2B15A] uppercase">One-tap tools</h2>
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
                      <span className="mt-1 block text-sm leading-6 text-[#F3EDE1]/65">{card.body}</span>
                    </span>
                    <span aria-hidden="true" className="text-xs font-semibold text-[#E2B15A]">{card.cta} ›</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      </div>

      <section className="relative mt-8" aria-label="Recommended next steps">
        <h2 className="text-xs font-semibold tracking-[0.08em] text-[#8FA584] uppercase">Suggested next steps</h2>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {NEXT_STEPS.map((step) => {
            const Icon = step.icon;
            return (
              <Link
                key={step.href}
                href={step.href}
                className="flex items-start gap-3 rounded-2xl border border-[#E2B15A]/15 bg-[#1C2416]/75 p-4 transition hover:border-[#E2B15A]/45"
              >
                <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#E2B15A]/12 text-[#E2B15A]">
                  <Icon className="h-5 w-5" />
                </span>
                <span className="min-w-0">
                  <span className="block text-[11px] font-semibold tracking-[0.08em] text-[#E2B15A] uppercase">{step.badge}</span>
                  <span className="mt-1 block text-sm leading-5 font-medium text-[#F6E7C8]">{step.label}</span>
                </span>
              </Link>
            );
          })}
        </div>
      </section>

      <div className="relative mt-6 sm:hidden">
        <SessionPanel />
      </div>

      {piSession.status !== "connected" && (
        <div
          className="fixed inset-x-0 z-40 sm:hidden"
          style={{
            bottom: "calc(64px + env(safe-area-inset-bottom))",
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
