import type { ReactNode } from "react";
import { Link } from "wouter";
import { ArrowLeft } from "lucide-react";

/*
 * DRAFT legal text staged for founder review. Source: DevWright Legal drafts
 * (legal-drafts/plu-lumina/terms-of-service.md). Not approved; do not publish or deploy until
 * every [BRENDEN TO CONFIRM] placeholder is resolved and Brenden signs off.
 */

const MARKER_RE = /(\[(?:BRENDEN TO CONFIRM|ATTORNEY REVIEW REQUIRED)[^\]]*\])/g;

function ConfirmBadge({ children }: { children: ReactNode }) {
  return (
    <mark className="rounded bg-amber-300/25 px-1.5 py-0.5 font-semibold text-amber-200 ring-1 ring-amber-300/60 [overflow-wrap:anywhere]">
      {children}
    </mark>
  );
}

function AttorneyBadge({ children }: { children: ReactNode }) {
  return (
    <mark className="rounded bg-sky-300/20 px-1.5 py-0.5 font-semibold text-sky-200 ring-1 ring-sky-300/50 [overflow-wrap:anywhere]">
      {children}
    </mark>
  );
}

function DraftText({ children }: { children: string }) {
  return (
    <>
      {children.split(MARKER_RE).map((part, i) => {
        if (part.startsWith("[BRENDEN TO CONFIRM")) return <ConfirmBadge key={i}>{part}</ConfirmBadge>;
        if (part.startsWith("[ATTORNEY REVIEW REQUIRED")) return <AttorneyBadge key={i}>{part}</AttorneyBadge>;
        return <span key={i}>{part}</span>;
      })}
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-base font-semibold text-white">{title}</h2>
      {children}
    </section>
  );
}

function DraftLegalShell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <article className="mx-auto w-full max-w-[430px] overflow-x-hidden break-words px-4 pt-8 pb-28 sm:max-w-2xl sm:pb-8">
      <Link
        href="/"
        className="inline-flex items-center gap-2 rounded-lg py-1.5 text-xs font-semibold text-white/70 transition-colors hover:text-[#F0C040]"
      >
        <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>Back to Home</span>
      </Link>
      <p className="mt-4 text-[11px] font-semibold tracking-[0.15em] text-[#F0C040] uppercase">PLU-Lumina</p>
      <h1 className="mt-2 text-3xl font-black text-gold-gradient">{title}</h1>
      <div className="mt-6 space-y-6 text-sm leading-6 text-white/70 [&_h2]:text-white [&_strong]:text-white/90">{children}</div>
    </article>
  );
}

export function TermsPage() {
  return (
    <DraftLegalShell title="Terms of Service">
      <div
        role="note"
        data-legal-draft="true"
        className="rounded-lg border border-amber-300/50 bg-amber-400/10 px-4 py-3 text-xs leading-5 text-amber-100"
      >
        <p className="font-bold uppercase tracking-[0.12em] text-amber-200">
          Draft — For Brenden Shawn Necy&apos;s review only. Not approved. Do not publish.
        </p>
        <p className="mt-1 text-amber-100/85">
          Pi-compliant draft prepared by DevWright Legal on December 21, 2026. Every{" "}
          <ConfirmBadge>BRENDEN TO CONFIRM</ConfirmBadge> field is highlighted and must be confirmed by
          Brenden, and every <AttorneyBadge>ATTORNEY REVIEW REQUIRED</AttorneyBadge> item needs licensed
          attorney review, before this text replaces the live page.
        </p>
      </div>

      <p className="text-xs text-white/55">
        <strong className="text-white/80">Effective date:</strong> <DraftText>{"[BRENDEN TO CONFIRM: effective date]"}</DraftText>
        <span className="mx-2">·</span>
        <strong className="text-white/80">Version:</strong> Pi-compliant draft 1.0
      </p>

      <Section title="1. Who we are">
        <p>
          1.1 <strong>PLU-Lumina</strong> (&ldquo;<strong>we</strong>&rdquo;, &ldquo;<strong>us</strong>&rdquo;) is a
          non-custodial Pi Network software companion operated by DevWright Labs{" "}
          <DraftText>{"[BRENDEN TO CONFIRM: legal entity name and registered address]"}</DraftText>.
        </p>
        <p>
          1.2 These Terms of Service (&ldquo;<strong>Terms</strong>&rdquo;) govern your use of PLU-Lumina, including
          on-chain intelligence, Lumina Shield risk scanning, the AI Contract Studio, Watchtower, and exports. By
          signing in with Pi or using PLU-Lumina, you agree to these Terms.
        </p>
        <p>
          1.3 <strong>Not affiliated with Pi Network.</strong> PLU-Lumina is an independent product of DevWright Labs.
          It is not owned, operated, endorsed, or sponsored by Pi Community Company or SocialChain Inc. &ldquo;Pi&rdquo;,
          &ldquo;Pi Network&rdquo; and the Pi logo are trademarks of PI Community Company; we use them only to say that
          PLU-Lumina works with the Pi Network, as the PI Trademark Usage Guidelines allow.
        </p>
      </Section>

      <Section title="2. What PLU-Lumina does">
        <p>
          2.1 PLU-Lumina helps you inspect public Pi chain data, check token setup, scan addresses and contracts for
          risk with Lumina Shield, draft or review token and contract files in the AI Contract Studio, and generate
          files (including receipts and CSV/PDF exports) that you run or keep yourself.
        </p>
        <p>
          2.2 <strong>Non-custodial.</strong> PLU-Lumina never holds, stakes, lends, borrows, bridges, or transmits user
          funds. It is not a bank, exchange, broker, wallet custodian, or money transmitter. You keep every secret key,
          seed phrase, and passphrase on your own device. The app never asks for them.
        </p>
        <p>
          2.3 <strong>Read-only on Mainnet.</strong> Mainnet tools are read-only. Nothing in PLU-Lumina signs or submits
          a Pi transaction for you. Contract Studio checks the same public inputs Pi checks and never claims a token is
          listed in the Pi Wallet.
        </p>
        <p>
          2.4 You sign in only with Pi Authentication. You may also use some features as a guest; guest work stays in
          the browser tab until you sign in.
        </p>
        <p>
          2.5 <DraftText>{"[BRENDEN TO CONFIRM: the December 18 review described deposits and app-to-user withdrawals in earlier PLU-Lumina code. The current product says it is non-custodial with no deposits. Confirm that deposits, balances, withdrawals, staking, and lending are permanently removed and will not return; if any return, these Terms must be rewritten and reviewed by a licensed Bahamas attorney for custody exposure under the Digital Assets and Registered Exchanges Act, 2024 (DARE Act).]"}</DraftText>
        </p>
      </Section>

      <Section title="3. Eligibility">
        <p>
          3.1 You must have a valid Pi Network account to sign in and be at least <strong>18 years old</strong> and at
          least the age of majority where you live. You are responsible for activity under your account.
        </p>
      </Section>

      <Section title="4. Fees and refunds">
        <p>
          4.1 The current product does not charge a fee, and there is no deposit, balance, or withdrawal to refund. If a
          paid plan is added later, its price and refund terms, including DevWright Labs&apos; 7-day first-plan refund
          standard, will be published before any charge.
        </p>
      </Section>

      <Section title="5. AI Contract Studio and risk scores">
        <p>
          5.1 The AI Contract Studio uses third-party AI models to turn plain-language descriptions into form inputs and
          contract code. AI output can be wrong or insecure. You are responsible for reviewing, testing, and deciding
          whether to deploy any code. Output is not legal, financial, investment, or security advice.
        </p>
        <p>
          5.2 Lumina Shield trust scores and risk information are automated indicators based on public data. They are
          not guarantees, endorsements, or findings of fraud.
        </p>
      </Section>

      <Section title="6. Prohibited Content, Apps, Goods &amp; Conduct">
        <p className="font-semibold text-white/90">
          <strong>
            PLU-Lumina enforces all Pi Network rules and Ecosystem guidelines, including the Pi Network Terms of
            Service, the Pi Network Developer Terms of Use, the Pi App Studio Community Guidelines, the Pi Trademark
            Usage Guidelines, the Mainnet Listing Requirements, and Pi Network&apos;s Child Safety Standards &amp; CSAE
            Compliance Policy. Anything those rules prohibit is prohibited on PLU-Lumina, even if it is not listed
            below.
          </strong>
        </p>
        <p>6.1 You may not use PLU-Lumina, including its Contract Studio, scanning tools, or exports, to:</p>
        <ul className="list-disc space-y-1.5 pl-5">
          <li><strong>Handle or facilitate illicit funds</strong>, including proceeds of crime, stolen Pi or other assets, or funds linked to fraud.</li>
          <li><strong>Evade sanctions</strong>, anti-money-laundering controls, or law-enforcement action, including by hiding the source or destination of funds.</li>
          <li><strong>Carry out or support illegal activity</strong> of any kind, including fraud, theft, extortion, trafficking, or the sale of illegal drugs, weapons, or other regulated goods.</li>
          <li><strong>Create malicious tokens or contracts</strong>, such as tokens or contracts designed to drain wallets, steal keys or passphrases, deceive holders, run rug pulls or Ponzi schemes, or impersonate Pi Network or other projects.</li>
          <li><strong>Misrepresent the value or valuation of Pi</strong>, or promote Pi-based gambling, betting, or lotteries.</li>
          <li><strong>Phish, scam, or misrepresent</strong> services, or ask anyone for Pi login credentials, passphrases, seed phrases, or private keys.</li>
          <li>Create, store, or share child sexual abuse material or any content involving child sexual exploitation or abuse (CSAE). PLU-Lumina has <strong>zero tolerance</strong> for CSAE.</li>
          <li>Harass, threaten, defame, or abuse others, or infringe intellectual property or privacy rights.</li>
          <li>Use &ldquo;Pi&rdquo; or the Pi logo in a token, project, or name in a way that suggests official Pi endorsement, unless licensed by Pi.</li>
          <li>Reverse engineer PLU-Lumina or Pi Network developer resources for unauthorized purposes, probe or attack PLU-Lumina, Pi Network, or other systems, upload malware, or abuse the AI features to generate prohibited content or bypass safety controls.</li>
          <li>Use automated scraping or bots that overload the service.</li>
        </ul>
        <p>
          6.2 <strong>Enforcement.</strong> We may restrict, suspend, or terminate access, delete saved projects that
          violate these Terms, and report illegal activity to law enforcement or Pi Network. Serious or repeated
          violations may also lead Pi Network to remove the app from its ecosystem.
        </p>
        <p>
          6.3 <strong>Reporting.</strong> Report misuse to{" "}
          <DraftText>{"[BRENDEN TO CONFIRM: abuse/support contact; earlier scaffolds list devwrightlabs@gmail.com]"}</DraftText>.
        </p>
      </Section>

      <Section title="7. Your content">
        <p>
          7.1 You keep ownership of the descriptions and files you create. You confirm you have the rights to anything
          you submit, and you are responsible for how you use generated output.
        </p>
      </Section>

      <Section title="8. Third-party services">
        <p>
          8.1 PLU-Lumina relies on Pi Network services, public chain data, hosting providers, and AI model providers. We
          are not responsible for their outages or errors.
        </p>
      </Section>

      <Section title="9. Disclaimers">
        <p>
          9.1 PLU-Lumina is provided &ldquo;as is&rdquo; and &ldquo;as available&rdquo;. Blockchain data may be delayed
          or incomplete. Pi and other tokens are volatile; nothing in PLU-Lumina is financial or investment advice.
        </p>
      </Section>

      <Section title="10. Limitation of liability">
        <p>
          10.1 To the maximum extent permitted by law, DevWright Labs is not liable for indirect, incidental, or
          consequential damages, or for losses arising from code, tokens, or contracts you create or deploy using
          PLU-Lumina. <DraftText>{"[ATTORNEY REVIEW REQUIRED]"}</DraftText>
        </p>
      </Section>

      <Section title="11. Indemnity">
        <p>
          11.1 You will indemnify DevWright Labs against claims arising from your use of PLU-Lumina or breach of these
          Terms, to the extent permitted by law. <DraftText>{"[ATTORNEY REVIEW REQUIRED]"}</DraftText>
        </p>
      </Section>

      <Section title="12. Changes">
        <p>12.1 We may update these Terms and will revise the effective date.</p>
      </Section>

      <Section title="13. Governing law">
        <p>
          13.1 <DraftText>{"[ATTORNEY REVIEW REQUIRED: governing law and dispute resolution.]"}</DraftText>
        </p>
      </Section>

      <Section title="14. Contact">
        <p>
          14.1 <DraftText>{"[BRENDEN TO CONFIRM: official contact email.]"}</DraftText>
        </p>
      </Section>

      <nav aria-label="Legal pages" className="flex flex-wrap gap-4 border-t border-white/10 pt-4 text-xs text-white/60">
        <Link href="/terms" className="underline hover:text-[#F0C040]">Terms of Service</Link>
        <Link href="/privacy" className="underline hover:text-[#F0C040]">Privacy Policy</Link>
        <Link href="/refund" className="underline hover:text-[#F0C040]">Refund Policy</Link>
      </nav>
    </DraftLegalShell>
  );
}
