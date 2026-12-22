import type { ReactNode } from "react";
import { Link } from "wouter";
import { ArrowLeft } from "lucide-react";

/*
 * DRAFT legal text staged for founder review. Source: DevWright Legal drafts
 * (legal-drafts/plu-lumina/privacy-policy.md). Not approved; do not publish or deploy until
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

export function PrivacyPage() {
  return (
    <DraftLegalShell title="Privacy Policy">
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
          1.1 <strong>PLU-Lumina</strong> is operated by DevWright Labs{" "}
          <DraftText>{"[BRENDEN TO CONFIRM: legal entity name and registered address]"}</DraftText>. It is independent of
          Pi Network. This policy explains what personal information PLU-Lumina collects, why, who it is shared with,
          and your choices.
        </p>
        <p>
          1.2 <strong>Data minimization.</strong> In line with Pi Network&apos;s Mainnet Listing Requirements,
          PLU-Lumina signs you in with Pi Authentication only and does not collect email addresses or phone numbers. It
          never collects secret keys, seed phrases, or passphrases.
        </p>
      </Section>

      <Section title="2. Information we collect">
        <ul className="list-disc space-y-1.5 pl-5">
          <li><strong>Pi identity (if you sign in):</strong> the Pi UID and username returned by Pi.</li>
          <li><strong>Contract Studio projects:</strong> token and contract projects you save, including token code, issuer name, description, image URL, home domain, supply, and public issuer and distributor addresses, plus saved versions.</li>
          <li><strong>AI Contract Studio prompts:</strong> the descriptions and conversation history you send to the AI assistant are processed to generate form inputs and code. We log AI usage metadata such as provider, model, token counts, and outcome. <DraftText>{"[BRENDEN TO CONFIRM: whether prompt text itself is stored, and for how long.]"}</DraftText></li>
          <li><strong>Public chain data you look up:</strong> wallet addresses, token details, and contract data you paste or search are already public on the Pi chain.</li>
          <li><strong>Guest work:</strong> stays in your browser until you sign in.</li>
          <li><strong>Technical data:</strong> IP address, device and browser information, and logs used for security, rate limiting, and reliability.</li>
        </ul>
      </Section>

      <Section title="3. How we use information">
        <p>
          3.1 To sign you in, save and show your projects, run AI Contract Studio requests, provide scanning and
          intelligence features, generate exports for you to download, prevent abuse, and comply with law. We do not
          sell personal data.
        </p>
      </Section>

      <Section title="4. Who we share information with">
        <ul className="list-disc space-y-1.5 pl-5">
          <li><strong>Pi Network</strong>, for sign-in.</li>
          <li><strong>AI model providers</strong> (Anthropic and/or xAI), which receive your Contract Studio descriptions, current form inputs, and recent conversation history to generate responses. <DraftText>{"[BRENDEN TO CONFIRM: which AI provider is used in production.]"}</DraftText> Do not enter secret keys, passphrases, or other sensitive personal information in AI prompts.</li>
          <li><strong>Hosting and database providers</strong>, such as Cloudflare (Workers and D1).</li>
          <li><strong>Authorities</strong>, where required by law.</li>
        </ul>
      </Section>

      <Section title="5. Local storage">
        <p>
          5.1 PLU-Lumina stores app state and guest work in your browser&apos;s local storage.{" "}
          <DraftText>{"[BRENDEN TO CONFIRM: whether a session token is stored and where.]"}</DraftText>
        </p>
      </Section>

      <Section title="6. International transfers">
        <p>
          6.1 Providers may process data outside your country.{" "}
          <DraftText>{"[ATTORNEY REVIEW REQUIRED: cross-border transfer rules.]"}</DraftText>
        </p>
      </Section>

      <Section title="7. Retention">
        <p>
          7.1 We keep signed-in account and project data while your account is active and as needed for security and
          legal obligations.{" "}
          <DraftText>{"[BRENDEN TO CONFIRM: retention periods, including AI usage logs.]"}</DraftText>
        </p>
      </Section>

      <Section title="8. Security">
        <p>8.1 We use reasonable measures to protect data, but no system is completely secure.</p>
      </Section>

      <Section title="9. Your rights">
        <p>
          9.1 You may request access, correction, or deletion of your account and saved projects.{" "}
          <DraftText>{"[BRENDEN TO CONFIRM: privacy contact.]"}</DraftText>
        </p>
      </Section>

      <Section title="10. Children">
        <p>10.1 PLU-Lumina is not directed to anyone under 18.</p>
      </Section>

      <Section title="11. Changes">
        <p>11.1 We may update this policy and will revise the effective date.</p>
      </Section>

      <Section title="12. Contact">
        <p>
          12.1 <DraftText>{"[BRENDEN TO CONFIRM: official privacy contact email.]"}</DraftText>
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
