import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { apiJson } from "../lib/api";
import { safeErrorSummary } from "../lib/safeErrorLog";
import { pageErrorMessage, type PageErrorCode } from "../lib/pageErrors";
import { safeLocalStorage } from "../lib/safeStorage";
import { useLuminaStore } from "../lib/store";

interface PublicSupportItem {
  id: string;
  kind: "bug" | "feature";
  visibility: "public";
  title: string;
  body: string;
  status: string;
  author: string;
  upvotes: number;
  voted: boolean;
  triageNote: string | null;
  createdAt: string;
}

interface PrivateSupportTicket {
  id: string;
  kind: "ticket";
  visibility: "private";
  title: string;
  body: string;
  status: string;
  ownerUsername: string | null;
  triageNote: string | null;
  createdAt: string;
}

function getGuestVoterKey(): string {
  try {
    const existing = safeLocalStorage.getItem("lumina-voter-key");
    if (existing) return existing;
    const created = `v_${Math.random().toString(36).slice(2, 12)}`;
    safeLocalStorage.setItem("lumina-voter-key", created);
    return created;
  } catch {
    return "v_browser";
  }
}

const STATUS_BADGE: Record<string, string> = {
  open: "border-[#E2B15A]/30 bg-[#E2B15A]/12 text-[#E2B15A]",
  planned: "border-[#8FA584]/35 bg-[#8FA584]/15 text-[#D7E4D2]",
  in_progress: "border-[#E2B15A]/50 bg-[#E2B15A]/20 text-[#F6E7C8]",
  resolved: "border-[#8FA584]/50 bg-[#243226] text-[#D7E4D2]",
  closed: "border-[#F3EDE1]/15 bg-[#F3EDE1]/5 text-[#F3EDE1]/55",
};

export function SupportPage() {
  const { piSession } = useLuminaStore();
  const [tab, setTab] = useState<"board" | "submit" | "tickets">("board");
  const [filterKind, setFilterKind] = useState<"all" | "bug" | "feature">("all");

  const [items, setItems] = useState<PublicSupportItem[]>([]);
  const [loadingBoard, setLoadingBoard] = useState(true);
  const [boardError, setBoardError] = useState<PageErrorCode | null>(null);

  const [tickets, setTickets] = useState<PrivateSupportTicket[]>([]);
  const [loadingTickets, setLoadingTickets] = useState(false);
  const [ticketsError, setTicketsError] = useState<PageErrorCode | null>(null);

  const [formKind, setFormKind] = useState<"feature" | "bug" | "ticket">("feature");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<PageErrorCode | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);

  const voterKey = useMemo(() => getGuestVoterKey(), []);

  const loadBoard = useCallback(async () => {
    setLoadingBoard(true);
    setBoardError(null);
    try {
      const qs = new URLSearchParams({ voterKey });
      if (filterKind !== "all") qs.set("kind", filterKind);
      const data = await apiJson<{ items: PublicSupportItem[] }>(`/support/items?${qs.toString()}`, {
        token: piSession.luminaJwt,
      });
      setItems(Array.isArray(data?.items) ? data.items : []);
    } catch (err) {
      console.error("[Lumina] Support board load failed:", safeErrorSummary(err));
      setBoardError("SUPPORT_BOARD_FAILED");
    } finally {
      setLoadingBoard(false);
    }
  }, [filterKind, piSession.luminaJwt, voterKey]);

  const loadTickets = useCallback(async () => {
    if (piSession.status !== "connected" || !piSession.luminaJwt) {
      setTickets([]);
      return;
    }
    setLoadingTickets(true);
    setTicketsError(null);
    try {
      const data = await apiJson<{ tickets: PrivateSupportTicket[] }>("/support/tickets", {
        token: piSession.luminaJwt,
      });
      setTickets(Array.isArray(data?.tickets) ? data.tickets : []);
    } catch (err) {
      console.error("[Lumina] Support tickets load failed:", safeErrorSummary(err));
      setTicketsError("SUPPORT_TICKETS_FAILED");
    } finally {
      setLoadingTickets(false);
    }
  }, [piSession.status, piSession.luminaJwt]);

  useEffect(() => {
    void loadBoard();
  }, [loadBoard]);

  useEffect(() => {
    if (tab === "tickets") void loadTickets();
  }, [tab, loadTickets]);

  async function handleUpvote(itemId: string) {
    try {
      const res = await apiJson<{ id: string; upvotes: number; voted: boolean }>(`/support/items/${itemId}/upvote`, {
        method: "POST",
        token: piSession.luminaJwt,
        body: JSON.stringify({ voterKey }),
      });
      setItems((prev) =>
        prev.map((item) =>
          item.id === itemId ? { ...item, upvotes: res.upvotes, voted: true } : item,
        ),
      );
    } catch (err) {
      console.error("[Lumina] Support upvote failed:", safeErrorSummary(err));
      setBoardError("SUPPORT_UPVOTE_FAILED");
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitError(null);
    setSubmitSuccess(null);

    if (formKind === "ticket" && piSession.status !== "connected") {
      setSubmitError("SUPPORT_SIGNIN_REQUIRED");
      return;
    }
    if (title.trim().length < 3) {
      setSubmitError("SUPPORT_TITLE_REQUIRED");
      return;
    }
    if (body.trim().length < 5) {
      setSubmitError("SUPPORT_DETAILS_REQUIRED");
      return;
    }

    setSubmitting(true);
    try {
      await apiJson("/support/items", {
        method: "POST",
        token: piSession.luminaJwt,
        body: JSON.stringify({
          kind: formKind,
          visibility: formKind === "ticket" ? "private" : "public",
          title: title.trim(),
          body: body.trim(),
        }),
      });
      setTitle("");
      setBody("");
      setSubmitSuccess(
        formKind === "ticket"
          ? "Private ticket saved. Only you and the support team can view it."
          : "Published to the public feedback board. Thank you for helping improve PLU-Lumina!",
      );
      if (formKind === "ticket") {
        void loadTickets();
      } else {
        void loadBoard();
      }
    } catch (err) {
      console.error("[Lumina] Support submission failed:", safeErrorSummary(err));
      setSubmitError("SUPPORT_SUBMIT_FAILED");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[430px] px-4 py-8 sm:max-w-4xl sm:px-8 sm:pb-12">
      <Link href="/" className="inline-flex min-h-[44px] min-w-[44px] items-center gap-1 text-xs font-semibold text-[#E2B15A] hover:underline">
        ← Back to Home
      </Link>

      <div className="mt-4">
        <p className="text-xs font-semibold tracking-[0.1em] text-[#8FA584] uppercase">Support &amp; Feedback Hub</p>
        <h1 className="mt-2 font-serif text-3xl font-semibold text-[#F6E7C8]">
          Shape PLU-Lumina or get private help.
        </h1>
        <p className="mt-2 text-sm leading-6 text-[#F3EDE1]/70">
          Upvote community feature requests, report bugs publicly, or open a private ticket linked to your Pi account. Direct email:{" "}
          <a href="mailto:devwrightlabs@gmail.com" className="inline-flex min-h-[44px] min-w-[44px] items-center font-semibold text-[#E2B15A] underline">
            devwrightlabs@gmail.com
          </a>
        </p>
      </div>

      <div className="mt-6 grid grid-cols-3 gap-2 rounded-2xl border border-[#E2B15A]/15 bg-[#1C2416]/80 p-1.5" role="tablist" aria-label="Support sections">
        {(
          [
            { id: "board", label: "Public Board" },
            { id: "submit", label: "Submit" },
            { id: "tickets", label: "My Tickets" },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`support-tab-${t.id}`}
            aria-controls={`support-panel-${t.id}`}
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`min-h-11 rounded-xl px-3 text-xs font-semibold transition ${
              tab === t.id
                ? "bg-[#E2B15A] text-[#141910]"
                : "text-[#F3EDE1]/70 hover:text-[#F6E7C8]"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div hidden={tab !== "board"}>
        <section id="support-panel-board" role="tabpanel" aria-labelledby="support-tab-board" className="mt-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex gap-2">
              {(["all", "feature", "bug"] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setFilterKind(k)}
                  className={`min-h-[44px] min-w-[44px] rounded-xl border px-3 text-xs font-semibold capitalize ${
                    filterKind === k
                      ? "border-[#E2B15A] bg-[#E2B15A]/15 text-[#E2B15A]"
                      : "border-[#F3EDE1]/12 text-[#F3EDE1]/65"
                  }`}
                >
                  {k === "all" ? "All items" : k === "bug" ? "Bugs" : "Features"}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                setFormKind("feature");
                setTab("submit");
              }}
              className="min-h-[44px] min-w-[44px] rounded-xl border border-[#E2B15A]/40 px-3 text-xs font-semibold text-[#E2B15A]"
            >
              + New request
            </button>
          </div>

          {loadingBoard && (
            <div data-state="loading" className="space-y-3">
              {[0, 1, 2].map((i) => (
                <div key={i} className="rounded-2xl border border-[#E2B15A]/10 bg-[#1C2416]/70 p-4 space-y-2">
                  <div className="skeleton-bar h-4 w-1/2" />
                  <div className="skeleton-bar h-4 w-full" />
                </div>
              ))}
            </div>
          )}

          {!loadingBoard && boardError && (
            <div data-state="error" role="alert" className="rounded-2xl border border-[#C4654A]/40 bg-[#3A241C] p-4 text-sm text-[#F3EDE1]">
              <p>{pageErrorMessage(boardError)}</p>
              <button
                type="button"
                onClick={() => void loadBoard()}
                className="mt-3 min-h-[44px] rounded-xl border border-[#E2B15A]/40 px-4 text-xs font-semibold text-[#E2B15A]"
              >
                Retry
              </button>
            </div>
          )}

          {!loadingBoard && !boardError && items.length === 0 && (
            <div data-state="empty" className="rounded-2xl border border-[#F3EDE1]/10 bg-[#1C2416]/70 p-6 text-center">
              <p className="text-sm font-semibold text-[#F6E7C8]">No public feedback items yet.</p>
              <p className="mt-2 text-xs leading-5 text-[#F3EDE1]/65">
                Be the first Pioneer to request a feature or flag a bug.
              </p>
              <button
                type="button"
                onClick={() => setTab("submit")}
                className="mt-4 min-h-11 rounded-2xl bg-[#E2B15A] px-5 text-xs font-semibold text-[#141910]"
              >
                Submit the first item
              </button>
            </div>
          )}

          {!loadingBoard && !boardError && items.length > 0 && (
            <ul className="space-y-3" data-state="success">
              {items.map((item) => (
                <li
                  key={item.id}
                  className="flex items-start gap-3 rounded-2xl border border-[#E2B15A]/15 bg-[#1C2416]/80 p-4"
                >
                  <button
                    type="button"
                    onClick={() => void handleUpvote(item.id)}
                    aria-label={`Upvote ${item.title}`}
                    className={`flex min-h-14 min-w-12 shrink-0 flex-col items-center justify-center rounded-xl border px-2 text-xs font-semibold transition ${
                      item.voted
                        ? "border-[#E2B15A] bg-[#E2B15A]/20 text-[#E2B15A]"
                        : "border-[#F3EDE1]/15 bg-[#141910]/60 text-[#F3EDE1]/80 hover:border-[#E2B15A]/50"
                    }`}
                  >
                    <span aria-hidden="true">▲</span>
                    <span>{item.upvotes}</span>
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-md bg-[#F3EDE1]/8 px-2 py-0.5 text-xs font-semibold tracking-wider text-[#F3EDE1]/70 uppercase">
                        {item.kind}
                      </span>
                      <span
                        className={`rounded-md border px-2 py-0.5 text-xs font-semibold uppercase ${
                          STATUS_BADGE[item.status] ?? STATUS_BADGE.open
                        }`}
                      >
                        {item.status.replace("_", " ")}
                      </span>
                    </div>
                    <h2 className="mt-2 text-base font-semibold text-[#F6E7C8]">{item.title}</h2>
                    <p className="mt-1 text-sm leading-6 text-[#F3EDE1]/70">{item.body}</p>
                    {item.triageNote && (
                      <p className="mt-2 rounded-xl border border-[#8FA584]/25 bg-[#243226]/70 px-3 py-2 text-xs text-[#D7E4D2]">
                        Team note: {item.triageNote}
                      </p>
                    )}
                    <p className="mt-2 text-xs text-[#F3EDE1]/45">Posted by {item.author}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div hidden={tab !== "submit"}>
        <section id="support-panel-submit" role="tabpanel" aria-labelledby="support-tab-submit" className="mt-6 rounded-2xl border border-[#E2B15A]/15 bg-[#1C2416]/80 p-5">
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold tracking-[0.08em] text-[#E2B15A] uppercase">
                Item type
              </label>
              <div className="mt-2 grid grid-cols-3 gap-2">
                {(
                  [
                    { id: "feature", label: "Feature (Public)" },
                    { id: "bug", label: "Bug (Public)" },
                    { id: "ticket", label: "Private Ticket" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setFormKind(opt.id)}
                    className={`min-h-11 rounded-xl border px-2 text-xs font-semibold ${
                      formKind === opt.id
                        ? "border-[#E2B15A] bg-[#E2B15A]/15 text-[#E2B15A]"
                        : "border-[#F3EDE1]/12 text-[#F3EDE1]/65"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              {formKind === "ticket" && (
                <p className="mt-2 text-xs text-[#8FA584]">
                  Private tickets require Pi sign-in and are never visible on the public board.
                </p>
              )}
            </div>

            <div>
              <label htmlFor="sup-title" className="block text-xs font-semibold text-[#F6E7C8]">
                Title
              </label>
              <input
                id="sup-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={formKind === "bug" ? "What broke and where?" : "Short summary of your request"}
                maxLength={140}
                className="mt-1.5 w-full rounded-xl border border-[#F3EDE1]/15 bg-[#141910] px-3.5 py-3 text-sm text-[#F6E7C8] placeholder:text-[#F3EDE1]/62 focus:border-[#E2B15A] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="sup-body" className="block text-xs font-semibold text-[#F6E7C8]">
                Details
              </label>
              <textarea
                id="sup-body"
                rows={4}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Include steps to reproduce, wallet tool used, or how this helps your workflow. Never paste your passphrase."
                maxLength={4000}
                className="mt-1.5 w-full rounded-xl border border-[#F3EDE1]/15 bg-[#141910] px-3.5 py-3 text-sm text-[#F6E7C8] placeholder:text-[#F3EDE1]/62 focus:border-[#E2B15A] focus:outline-none"
              />
            </div>

            {submitError && (
              <p role="alert" data-state="error" className="rounded-xl border border-[#C4654A]/40 bg-[#3A241C] px-3.5 py-2.5 text-xs text-[#F3EDE1]">
                {pageErrorMessage(submitError)}
              </p>
            )}

            {submitSuccess && (
              <p role="status" data-state="success" className="rounded-xl border border-[#8FA584]/40 bg-[#243226] px-3.5 py-2.5 text-xs text-[#D7E4D2]">
                {submitSuccess}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="min-h-12 w-full rounded-2xl bg-[#E2B15A] px-5 text-sm font-semibold text-[#141910] disabled:opacity-60"
            >
              {submitting ? "Sending…" : formKind === "ticket" ? "Send Private Ticket" : "Post to Public Board"}
            </button>
          </form>
        </section>
      </div>

      <div hidden={tab !== "tickets"}>
        <section id="support-panel-tickets" role="tabpanel" aria-labelledby="support-tab-tickets" className="mt-6 space-y-4">
          {piSession.status !== "connected" ? (
            <div data-state="empty" className="rounded-2xl border border-[#E2B15A]/20 bg-[#1C2416]/80 p-5 space-y-4">
              <p className="text-sm font-semibold text-[#F6E7C8]">Sign in with Pi to access private tickets</p>
              <p className="text-xs leading-5 text-[#F3EDE1]/70">
                Private tickets are strictly tied to your Pi account so nobody else can view them. Use the sign-in button at the top of the page.
              </p>
            </div>
          ) : loadingTickets ? (
            <div data-state="loading" className="space-y-3">
              <div className="rounded-2xl border border-[#E2B15A]/10 bg-[#1C2416]/70 p-4 space-y-2">
                <div className="skeleton-bar h-4 w-1/2" />
                <div className="skeleton-bar h-4 w-full" />
              </div>
            </div>
          ) : ticketsError ? (
            <div data-state="error" role="alert" className="rounded-2xl border border-[#C4654A]/40 bg-[#3A241C] p-4 text-sm text-[#F3EDE1]">
              <p>{pageErrorMessage(ticketsError)}</p>
              <button type="button" onClick={() => void loadTickets()} className="mt-3 min-h-[44px] rounded-xl border border-[#E2B15A]/40 px-4 text-xs font-semibold text-[#E2B15A]">
                Retry
              </button>
            </div>
          ) : tickets.length === 0 ? (
            <div data-state="empty" className="rounded-2xl border border-[#F3EDE1]/10 bg-[#1C2416]/70 p-6 text-center">
              <p className="text-sm font-semibold text-[#F6E7C8]">No private tickets yet.</p>
              <p className="mt-2 text-xs text-[#F3EDE1]/65">Need account or billing help? Open a private ticket in one tap.</p>
              <button
                type="button"
                onClick={() => {
                  setFormKind("ticket");
                  setTab("submit");
                }}
                className="mt-4 min-h-11 rounded-2xl bg-[#E2B15A] px-5 text-xs font-semibold text-[#141910]"
              >
                Open Private Ticket
              </button>
            </div>
          ) : (
            <ul className="space-y-3" data-state="success">
              {tickets.map((tk) => (
                <li key={tk.id} className="rounded-2xl border border-[#E2B15A]/15 bg-[#1C2416]/80 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-mono text-[#F3EDE1]/50">{tk.id}</span>
                    <span className={`rounded-md border px-2 py-0.5 text-xs font-semibold uppercase ${STATUS_BADGE[tk.status] ?? STATUS_BADGE.open}`}>
                      {tk.status.replace("_", " ")}
                    </span>
                  </div>
                  <h2 className="mt-2 text-base font-semibold text-[#F6E7C8]">{tk.title}</h2>
                  <p className="mt-1 text-sm leading-6 text-[#F3EDE1]/70">{tk.body}</p>
                  {tk.triageNote && (
                    <p className="mt-2 rounded-xl border border-[#8FA584]/25 bg-[#243226]/70 px-3 py-2 text-xs text-[#D7E4D2]">
                      Support reply: {tk.triageNote}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
