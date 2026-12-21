function LegalShell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <article className="mx-auto w-full max-w-[430px] px-4 py-8 sm:max-w-2xl">
      <p className="text-[11px] font-semibold tracking-[0.15em] text-[#F0C040] uppercase">PLU-Lumina</p>
      <h1 className="mt-2 text-3xl font-black text-gold-gradient">{title}</h1>
      <div className="mt-6 space-y-4 text-sm leading-6 text-white/70">{children}</div>
    </article>
  );
}

export function TermsPage() {
  return (
    <LegalShell title="Terms">
      <p>PLU-Lumina is a 100% non-custodial Pi Network software companion from DevWright Labs. It helps you inspect public Pi chain data, check token setup, and generate files you run on your own computer.</p>
      <p>PLU-Lumina never holds, stakes, lends, borrows, bridges, or transmits user funds. It is not a bank, exchange, broker, wallet custodian, or money transmitter.</p>
      <p>You sign in only with Pi. You keep every secret key, seed phrase, and passphrase on your own device. The app never asks for them.</p>
      <p>Mainnet tools are read-only. Nothing in PLU-Lumina signs or submits a Pi transaction for you.</p>
      <p>Contract Studio checks the same public inputs Pi checks. It never claims a token is listed in the Pi Wallet.</p>
    </LegalShell>
  );
}

export function PrivacyPage() {
  return (
    <LegalShell title="Privacy">
      <p>If you sign in with Pi, PLU-Lumina stores the Pi uid and username returned by Pi, plus the Contract Studio projects you save. Guest work stays in this browser tab until you sign in.</p>
      <p>Public wallet addresses and token metadata you paste are already public on the Pi chain. We do not collect secret keys.</p>
      <p>Optional exports such as receipts and tax CSV/PDF files are generated for you to download. We do not sell personal data.</p>
    </LegalShell>
  );
}

export function RefundPage() {
  return (
    <LegalShell title="Refund Policy">
      <p>PLU-Lumina does not take custody of Pi or any other asset, and the current product does not charge a fee. There is no deposit, balance, or withdrawal to refund.</p>
      <p>If a paid plan is added later, refund terms will be published here before any charge. Until then, this policy records that PLU-Lumina is software only.</p>
    </LegalShell>
  );
}
