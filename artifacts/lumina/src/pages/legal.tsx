import { Link } from "wouter";

const legalLinkClass = "inline-flex min-h-[44px] min-w-[44px] max-w-full items-center py-3 align-middle leading-5 text-[#E2B15A] underline [overflow-wrap:anywhere]";

function LegalShell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <article className="mx-auto w-full max-w-[430px] px-4 py-8 pb-[calc(112px+env(safe-area-inset-bottom))] sm:max-w-2xl sm:pb-12">
      <Link href="/" className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 text-sm font-semibold text-[#E2B15A] hover:underline">
        ← Back to Home
      </Link>
      <p className="mt-4 text-sm font-semibold tracking-[0.15em] text-[#E2B15A] uppercase">PLU-Lumina</p>
      <h1 className="mt-2 font-serif text-3xl font-semibold text-[#F6E7C8]">{title}</h1>
      <div className="mt-6 space-y-4 text-sm leading-6 text-[#F3EDE1]/75">{children}</div>
      <div className="mt-8 rounded-2xl border border-[#E2B15A]/15 bg-[#1C2416]/80 p-4 text-sm leading-6 text-[#F3EDE1]/85">
        Questions or legal notices: <a href="mailto:devwrightlabs@gmail.com" className={`${legalLinkClass} font-semibold`}>devwrightlabs@gmail.com</a> · Or open the <Link href="/support" className={`${legalLinkClass} font-semibold`}>Support Hub</Link>.
      </div>
    </article>
  );
}

export function TermsPage() {
  return (
    <LegalShell title="Terms of Service">
      <p>PLU-Lumina is a 100% non-custodial Pi Network software companion from DevWright Labs. It helps you verify public Pi chain data, check token and link risks, and draft Testnet contract files you run on your own computer.</p>
      <p>PLU-Lumina never holds, stakes, lends, borrows, bridges, or transmits user funds. It is not a bank, exchange, broker, wallet custodian, or money transmitter.</p>
      <p>You sign in only with Pi. You keep every secret key, seed phrase, and passphrase on your own device. PLU-Lumina never asks for them.</p>
      <p>Mainnet tools are read-only. Nothing in PLU-Lumina signs or submits a Pi blockchain transaction on your behalf.</p>
      <p>Contract Studio checks the same public inputs Pi checks. It never claims a token is endorsed or listed in the Pi Wallet. Prohibited or harmful content, including zero-tolerance CSAE, fraud, or phishing schemes, is strictly forbidden on public feedback boards.</p>
    </LegalShell>
  );
}

export function PrivacyPage() {
  return (
    <LegalShell title="Privacy Policy">
      <p>If you sign in with Pi, PLU-Lumina stores only the Pi uid and username returned by Pi, plus the Contract Studio projects, optional private support tickets, and software plan entitlements you create. Guest work stays in your browser until you sign in.</p>
      <p>Public wallet addresses and token metadata you paste are already public on the Pi chain. We never collect secret keys, seed phrases, or wallet passphrases.</p>
      <p>Private support tickets are strictly scoped to your Pi account and are never displayed on the public feedback board. Optional exports such as receipts and tax CSV/PDF files are generated for you to download. We do not sell personal data.</p>
      <p>To request account or ticket data deletion, email <a href="mailto:devwrightlabs@gmail.com" className={legalLinkClass}>devwrightlabs@gmail.com</a>.</p>
    </LegalShell>
  );
}

export function RefundPage() {
  return (
    <LegalShell title="Refund Policy">
      <p>PLU-Lumina does not take custody of Pi or any other asset. There is never a user deposit, wallet balance, or withdrawal held by DevWright Labs.</p>
      <p>Core PLU-Lumina tools are free to use. For optional non-custodial software subscriptions or one-time Contract Studio add-on packs (when live Pi billing is enabled), DevWright Labs offers a 7-day full refund on your first plan charge or unused add-on pack.</p>
      <p>To request a software license refund, submit a private ticket in the <Link href="/support" className={legalLinkClass}>Support Hub</Link> or email <a href="mailto:devwrightlabs@gmail.com" className={legalLinkClass}>devwrightlabs@gmail.com</a> with your Pi username and transaction ID.</p>
    </LegalShell>
  );
}
