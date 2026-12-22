function LegalShell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <article className="mx-auto w-full max-w-[430px] px-4 py-8 sm:max-w-2xl">
      <p className="text-[11px] font-semibold tracking-[0.15em] text-[#F0C040] uppercase">PLU-Lumina</p>
      <h1 className="mt-2 text-3xl font-black text-gold-gradient">{title}</h1>
      <div className="mt-6 space-y-4 text-sm leading-6 text-white/70">{children}</div>
    </article>
  );
}

export { TermsPage } from "./terms";
export { PrivacyPage } from "./privacy";

export function RefundPage() {
  return (
    <LegalShell title="Refund Policy">
      <p>PLU-Lumina does not take custody of Pi or any other asset, and the current product does not charge a fee. There is no deposit, balance, or withdrawal to refund.</p>
      <p>If a paid plan is added later, refund terms will be published here before any charge. Until then, this policy records that PLU-Lumina is software only.</p>
    </LegalShell>
  );
}
