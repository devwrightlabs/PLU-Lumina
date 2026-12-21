import { Link } from "wouter";

const CARDS = [
  { href: "/studio", title: "Contract Studio", body: "Generate, check, and rehearse a Pi Testnet token and experimental contract files." },
  { href: "/history", title: "History and receipts", body: "Read public Pi payments and export CSV or PDF receipts." },
  { href: "/shield", title: "Lumina Shield", body: "Check messages, links, and addresses for common Pi scam patterns." },
  { href: "/watchtower", title: "Lockup watchtower", body: "Watch several wallets for unlock dates and whale or exchange movements." },
  { href: "/portfolio", title: "Portfolio", body: "Read-only Pi balances with a USD estimate and price chart." },
];

export function HomePage() {
  return (
    <div className="mx-auto w-full max-w-[430px] px-4 py-8 sm:max-w-3xl">
      <p className="text-[11px] font-semibold tracking-[0.15em] text-emerald-400/80 uppercase">Non-custodial · Pi only</p>
      <h1 className="mt-2 text-4xl font-black text-gold-gradient">PLU-Lumina</h1>
      <p className="mt-3 text-sm leading-6 text-white/55">
        A Pi Network software companion. It never holds your funds, never asks for a secret key, and never acts as a bank or exchange.
      </p>
      <div className="mt-8 space-y-3">
        {CARDS.map((card) => (
          <Link key={card.href} href={card.href} className="block rounded-2xl border border-white/10 px-4 py-4">
            <p className="text-sm font-bold text-[#F0C040]">{card.title}</p>
            <p className="mt-1 text-sm text-white/50">{card.body}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}
