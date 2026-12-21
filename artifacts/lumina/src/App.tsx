import { Link, Route, Router as WouterRouter, Switch, useLocation } from "wouter";
import { StoreHydrator } from "./components/StoreHydrator";
import { PiConnectButton } from "./components/PiConnectButton";
import { HomePage } from "./pages/home";
import { StudioPage } from "./pages/studio";
import { HistoryPage, PortfolioPage, ShieldPage, WatchtowerPage } from "./pages/intel";
import { PrivacyPage, RefundPage, TermsPage } from "./pages/legal";
import NotFound from "./pages/not-found";

const NAV = [
  { href: "/", label: "Home" },
  { href: "/studio", label: "Studio" },
  { href: "/history", label: "History" },
  { href: "/shield", label: "Shield" },
  { href: "/watchtower", label: "Watch" },
  { href: "/portfolio", label: "Portfolio" },
];

function Layout({ children }: { children: React.ReactNode }) {
  const [location] = useLocation();
  return (
    <div className="relative flex min-h-full flex-col overflow-x-hidden bg-[#0A0A0F] text-[#E8E8F0] antialiased">
      <StoreHydrator />
      <header className="sticky top-0 z-50 border-b border-white/[0.06]" style={{ background: "rgba(10,10,15,0.85)", backdropFilter: "blur(28px)" }}>
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-4">
          <Link href="/" className="flex items-center gap-2">
            <span className="text-2xl text-[#F0C040]" aria-hidden="true">◆</span>
            <span className="text-sm font-black tracking-[0.2em] text-gold-gradient uppercase">Lumina</span>
          </Link>
          <PiConnectButton />
        </div>
        <nav aria-label="Primary navigation" className="mx-auto hidden max-w-5xl gap-4 overflow-x-auto px-4 pb-3 sm:flex">
          {NAV.map((item) => (
            <Link key={item.href} href={item.href} className={`nav-link text-[11px] font-semibold tracking-[0.15em] uppercase ${location === item.href ? "text-[#F0C040]" : "text-white/35"}`}>
              {item.label}
            </Link>
          ))}
        </nav>
      </header>
      <main className="relative z-10 flex flex-1 flex-col pb-24 sm:pb-8">{children}</main>
      <nav aria-label="Phone navigation" className="fixed inset-x-0 bottom-0 z-50 border-t border-white/10 bg-[#0A0A0F]/95 px-2 pt-2 sm:hidden" style={{ paddingBottom: "calc(8px + env(safe-area-inset-bottom))" }}>
        <ul className="mx-auto flex max-w-[430px] justify-between">
          {NAV.map((item) => (
            <li key={item.href}>
              <Link href={item.href} className={`flex min-h-11 min-w-11 items-center justify-center px-1 text-[10px] font-bold uppercase ${location === item.href ? "text-[#F0C040]" : "text-white/40"}`}>
                {item.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <footer className="relative z-10 border-t border-white/[0.05] px-4 py-6 text-center" style={{ paddingBottom: "calc(88px + env(safe-area-inset-bottom))" }}>
        <p className="text-[10px] tracking-[0.15em] text-white/25 uppercase">© {new Date().getFullYear()} DevWright Labs · PLU-Lumina · Non-custodial</p>
        <p className="mt-2 flex justify-center gap-4 text-[11px] text-white/40">
          <Link href="/terms">Terms</Link>
          <Link href="/privacy">Privacy</Link>
          <Link href="/refund">Refund Policy</Link>
        </p>
      </footer>
    </div>
  );
}

function Router() {
  return (
    <Layout>
      <Switch>
        <Route path="/" component={HomePage} />
        <Route path="/studio" component={StudioPage} />
        <Route path="/history" component={HistoryPage} />
        <Route path="/shield" component={ShieldPage} />
        <Route path="/watchtower" component={WatchtowerPage} />
        <Route path="/portfolio" component={PortfolioPage} />
        <Route path="/terms" component={TermsPage} />
        <Route path="/privacy" component={PrivacyPage} />
        <Route path="/refund" component={RefundPage} />
        <Route component={NotFound} />
      </Switch>
    </Layout>
  );
}

export default function App() {
  return (
    <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
      <Router />
    </WouterRouter>
  );
}
