import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, Route, Router as WouterRouter, Switch, useLocation } from "wouter";
import { StoreHydrator } from "./components/StoreHydrator";
import { PiConnectButton } from "./components/PiConnectButton";
import { SignOutButton } from "./components/SignOutButton";
import {
  MarkHistory,
  MarkHome,
  MarkLumina,
  MarkPortfolio,
  MarkShield,
  MarkSpark,
  MarkStudio,
  MarkSupport,
  MarkTower,
} from "./components/marks";
import { HomePage } from "./pages/home";
import { StudioPage } from "./pages/studio";
import { HistoryPage, PortfolioPage, ShieldPage, WatchtowerPage } from "./pages/intel";
import { SupportPage } from "./pages/support";
import { ProPage } from "./pages/pro";
import { AdminFeaturesPage } from "./pages/admin-features";
import { FeatureFlagsProvider } from "./lib/features";
import { PrivacyPage, RefundPage, TermsPage } from "./pages/legal";
import NotFound from "./pages/not-found";

const DESKTOP_NAV = [
  { href: "/", label: "Home", icon: MarkHome },
  { href: "/shield", label: "Shield", icon: MarkShield },
  { href: "/studio", label: "Studio", icon: MarkStudio },
  { href: "/watchtower", label: "Watch", icon: MarkTower },
  { href: "/history", label: "History", icon: MarkHistory },
  { href: "/portfolio", label: "Portfolio", icon: MarkPortfolio },
  { href: "/support", label: "Support", icon: MarkSupport },
  { href: "/pro", label: "Pro", icon: MarkSpark },
];

const MOBILE_NAV = [
  { href: "/", label: "Home", icon: MarkHome },
  { href: "/shield", label: "Shield", icon: MarkShield },
  { href: "/studio", label: "Studio", icon: MarkStudio },
  { href: "/watchtower", label: "Watch", icon: MarkTower },
  { href: "/support", label: "Support", icon: MarkSupport },
  { href: "/pro", label: "Pro", icon: MarkSpark },
];


const ROUTE_TITLES: Record<string, string> = {
  "/": "PLU-Lumina — Wallet & Smart Contract Intelligence",
  "/shield": "Lumina Shield — PLU-Lumina",
  "/studio": "Contract Studio — PLU-Lumina",
  "/watchtower": "Unlock Watchtower — PLU-Lumina",
  "/portfolio": "Portfolio — PLU-Lumina",
  "/history": "Receipts & History — PLU-Lumina",
  "/support": "Support Hub — PLU-Lumina",
  "/pro": "Lumina Pro — PLU-Lumina",
  "/admin/features": "Feature Flags — PLU-Lumina",
  "/terms": "Terms of Service — PLU-Lumina",
  "/privacy": "Privacy Policy — PLU-Lumina",
  "/refund": "Refund Policy — PLU-Lumina",
};

function Layout({ children }: { children: React.ReactNode }) {
  const [location] = useLocation();
  const phoneNavRef = useRef<HTMLElement>(null);
  const [phoneNavHeight, setPhoneNavHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    const nav = phoneNavRef.current;
    if (!nav) return;
    const measure = () => {
      const height = nav.getBoundingClientRect().height;
      if (height === 0) {
        setPhoneNavHeight(null);
        return;
      }
      // The nav's bottom padding already includes the safe-area inset.
      // Store the height without it so the shared layout adds that inset once.
      const style = getComputedStyle(nav);
      const safeArea = Math.max(0, parseFloat(style.paddingBottom) - parseFloat(style.paddingTop));
      setPhoneNavHeight(height - safeArea);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(nav);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const path = location.length > 1 && location.endsWith("/") ? location.slice(0, -1) : location;
    const known = Boolean(ROUTE_TITLES[path]);
    document.title = known ? ROUTE_TITLES[path] : "Page Not Found — PLU-Lumina";
    let robots = document.querySelector('meta[name="robots"]');
    if (!robots) {
      robots = document.createElement("meta");
      robots.setAttribute("name", "robots");
      document.head.appendChild(robots);
    }
    robots.setAttribute("content", known ? "index, follow" : "noindex, nofollow");
    let canonical = document.querySelector('link[rel="canonical"]');
    if (!known) {
      canonical?.remove();
    } else {
      if (!canonical) {
        canonical = document.createElement("link");
        canonical.setAttribute("rel", "canonical");
        document.head.appendChild(canonical);
      }
      const canonicalPath = path === "/" ? "/" : path;
      canonical.setAttribute("href", "https://plu-lumina-app.pages.dev" + canonicalPath);
    }
  }, [location]);
  return (
    <div className="lumina-layout relative flex min-h-full flex-col overflow-x-clip bg-[var(--lumina-bg)] text-[var(--lumina-fg)] antialiased" style={phoneNavHeight === null ? undefined : ({ "--lumina-phone-nav-height": `${phoneNavHeight}px` } as React.CSSProperties)}>
      <a href="#main" className="skip-link">Skip to content</a>
      <StoreHydrator />
      <header className="lumina-header sticky top-0 z-50 border-b border-[#E2B15A]/10">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-4">
          <Link href="/" className="flex min-w-0 items-center gap-2">
            <span className="module-mark h-8 w-8 rounded-lg" aria-hidden="true">
              <MarkLumina className="h-5 w-5" />
            </span>
            <span className="truncate font-serif text-base font-semibold tracking-normal text-[#F6E7C8]">PLU-Lumina</span>
          </Link>
          <div className="flex shrink-0 items-center gap-2">
            <PiConnectButton />
            <SignOutButton />
          </div>
        </div>
        <nav aria-label="Primary navigation" className="mx-auto hidden max-w-5xl gap-4 overflow-x-auto px-4 pb-4 sm:flex">
          {DESKTOP_NAV.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              aria-current={location === item.href ? "page" : undefined}
              className={`nav-link inline-flex min-h-[40px] items-center text-xs font-semibold tracking-[0.08em] uppercase ${
                location === item.href ? "text-[#E2B15A]" : "text-[#F3EDE1]/60"
              }`}
            >
              {item.label}
            </Link>
          ))}
        </nav>
      </header>
      <main id="main" tabIndex={-1} className="relative z-10 flex flex-1 flex-col">{children}</main>
      <nav ref={phoneNavRef} aria-label="Phone navigation" className="phone-nav fixed inset-x-0 bottom-0 z-50 border-t border-[#E2B15A]/15 bg-[#141910] sm:hidden">
        <ul className="mx-auto grid w-full max-w-[430px] grid-cols-6">
          {MOBILE_NAV.map((item) => {
            const Icon = item.icon;
            const active = location === item.href;
            return (
              <li key={item.href} className="min-w-0">
                <Link
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-12 flex-col items-center justify-center gap-1 px-1 text-xs font-semibold ${
                    active ? "text-[#E2B15A]" : "text-[#F3EDE1]/60"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span className="max-w-full truncate">{item.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <footer className="lumina-footer relative z-10 border-t border-[#F3EDE1]/8 px-4 pt-6 pb-6 text-center sm:pb-8">
        <p className="text-sm tracking-[0.12em] text-[#F3EDE1]/85 uppercase">
          © {new Date().getFullYear()} DevWright Labs · PLU-Lumina · 100% Non-custodial
        </p>
        <p className="mt-3 flex flex-wrap justify-center gap-4 text-sm text-[#F3EDE1]/85">
          <Link href="/terms" className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center px-2">Terms</Link>
          <Link href="/privacy" className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center px-2">Privacy</Link>
          <Link href="/refund" className="inline-flex min-h-[44px] items-center">Refund Policy</Link>
          <Link href="/support" className="inline-flex min-h-[44px] items-center">Support Hub</Link>
          <Link href="/pro" className="inline-flex min-h-[44px] items-center">Lumina Pro</Link>
        </p>
        <p className="mt-2 text-sm text-[#F3EDE1]/85">
          Support: <a href="mailto:devwrightlabs@gmail.com" className="inline-flex min-h-[44px] items-center text-[#E2B15A] underline">devwrightlabs@gmail.com</a>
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
        <Route path="/support" component={SupportPage} />
        <Route path="/pro" component={ProPage} />
        <Route path="/admin/features" component={AdminFeaturesPage} />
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
    <FeatureFlagsProvider>
      <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
        <Router />
      </WouterRouter>
    </FeatureFlagsProvider>
  );
}
