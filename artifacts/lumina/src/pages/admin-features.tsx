import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "wouter";
import {
  AlertTriangle,
  ArrowLeft,
  History,
  KeyRound,
  Lock,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Sliders,
} from "lucide-react";
import { apiJson } from "../lib/api";
import { safeErrorSummary } from "../lib/safeErrorLog";
import { pageErrorMessage, type PageErrorCode } from "../lib/pageErrors";
import { useFeatures } from "../lib/features";
import { safeSessionStorage } from "../lib/safeStorage";

interface AdminFlagRow {
  key: string;
  enabled: boolean;
  stage: string;
  compliance_tier: number;
  requires_legal_signoff: boolean;
  legal_signoff_ref: string | null;
  description: string;
  updated_by: string;
  updated_at: string;
}

interface AdminAuditRow {
  id: number;
  flag_key: string;
  previous_enabled: boolean;
  new_enabled: boolean;
  actor: string;
  reason: string;
  created_at: string;
}

interface AdminFeaturesResponse {
  flags: AdminFlagRow[];
  audit: AdminAuditRow[];
  tier1_paused?: boolean;
}

interface PatchFlagResponse {
  flag: AdminFlagRow;
  audit: AdminAuditRow | null;
}

const SESSION_KEY = "lumina_feature_admin_token";

function readSessionToken(): string {
  try {
    return safeSessionStorage.getItem(SESSION_KEY) || "";
  } catch {
    return "";
  }
}

function writeSessionToken(token: string): void {
  try {
    if (token) safeSessionStorage.setItem(SESSION_KEY, token);
    else safeSessionStorage.removeItem(SESSION_KEY);
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

export function AdminFeaturesPage() {
  const { refresh: refreshPublicFlags } = useFeatures();
  const [token, setToken] = useState<string>(() => readSessionToken());
  const [tokenInput, setTokenInput] = useState<string>("");
  const [flags, setFlags] = useState<AdminFlagRow[]>([]);
  const [audit, setAudit] = useState<AdminAuditRow[]>([]);
  const [tier1Paused, setTier1Paused] = useState(true);
  const [status, setStatus] = useState<"locked" | "loading" | "empty" | "error" | "success">(() =>
    readSessionToken() ? "loading" : "locked",
  );
  const [errorMessage, setErrorMessage] = useState<PageErrorCode | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<PageErrorCode | null>(null);

  const loadAdminFlags = useCallback(async (adminToken: string) => {
    const trimmed = adminToken.trim();
    if (!trimmed) {
      setStatus("locked");
      return;
    }
    setStatus("loading");
    setErrorMessage(null);
    setActionError(null);
    try {
      const res = await apiJson<AdminFeaturesResponse>("/admin/features", {
        cache: "no-store",
        headers: { "X-Admin-Token": trimmed },
      });
      const nextFlags = Array.isArray(res?.flags) ? res.flags : null;
      const nextAudit = Array.isArray(res?.audit) ? res.audit : [];
      if (!nextFlags) {
        setFlags([]);
        setAudit([]);
        setErrorMessage("ADMIN_UNEXPECTED_PAYLOAD");
        setStatus("error");
        return;
      }
      setFlags(nextFlags);
      setAudit(nextAudit);
      setTier1Paused(res?.tier1_paused !== false);
      setStatus(nextFlags.length === 0 ? "empty" : "success");
    } catch (err) {
      setFlags([]);
      setAudit([]);
      console.error("[Lumina] Feature flags load failed:", safeErrorSummary(err));
      setErrorMessage("ADMIN_LOAD_FAILED");
      setStatus("error");
    }
  }, []);

  useEffect(() => {
    if (token) {
      void loadAdminFlags(token);
    }
  }, [token, loadAdminFlags]);

  function handleUnlock(e: FormEvent) {
    e.preventDefault();
    const trimmed = tokenInput.trim();
    if (!trimmed) return;
    writeSessionToken(trimmed);
    setToken(trimmed);
    setTokenInput("");
  }

  function handleLock() {
    writeSessionToken("");
    setToken("");
    setTokenInput("");
    setFlags([]);
    setAudit([]);
    setErrorMessage(null);
    setActionError(null);
    setStatus("locked");
  }

  async function handleToggle(flag: AdminFlagRow) {
    if (!token || busyKey) return;
    setBusyKey(flag.key);
    setActionError(null);
    try {
      const res = await apiJson<PatchFlagResponse>(`/admin/features/${encodeURIComponent(flag.key)}`, {
        method: "PATCH",
        headers: { "X-Admin-Token": token },
        body: JSON.stringify({
          enabled: !flag.enabled,
          reason: !flag.enabled ? "Enabled via /admin/features" : "Disabled via /admin/features",
        }),
      });
      if (res?.flag) {
        setFlags((prev) => prev.map((row) => (row.key === flag.key ? res.flag : row)));
      }
      if (res?.audit) {
        setAudit((prev) => [res.audit as AdminAuditRow, ...prev].slice(0, 25));
      }
      await refreshPublicFlags();
    } catch (err) {
      console.error("[Lumina] Feature flag update failed:", safeErrorSummary(err));
      setActionError("ADMIN_UPDATE_FAILED");
    } finally {
      setBusyKey(null);
    }
  }

  const tier0 = flags.filter((f) => f.compliance_tier === 0);
  const tier1 = flags.filter((f) => f.compliance_tier === 1);
  const tier2 = flags.filter((f) => f.compliance_tier === 2 || f.requires_legal_signoff);
  const recentAudit = audit.slice(0, 10);

  function renderFlagList(rows: AdminFlagRow[], tierLabel: string) {
    if (rows.length === 0) {
      return (
        <p className="rounded-xl border border-[#F3EDE1]/10 bg-[#1C2416]/50 px-4 py-3 text-xs text-[#F3EDE1]/60">
          No {tierLabel} flags seeded.
        </p>
      );
    }
    return (
      <ul className="space-y-3">
        {rows.map((flag) => {
          const isTier2 = flag.compliance_tier === 2 || flag.requires_legal_signoff;
          const missingLegalRef = isTier2 && !(flag.legal_signoff_ref && flag.legal_signoff_ref.trim());
          const tier1Blocked = flag.compliance_tier === 1 && tier1Paused && !flag.enabled;
          const disabled = busyKey === flag.key || missingLegalRef || tier1Blocked;
          return (
            <li
              key={flag.key}
              className="rounded-2xl border border-[#E2B15A]/15 bg-[#1C2416]/80 p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="break-all font-mono text-sm font-semibold text-[#F6E7C8]">
                      {flag.key}
                    </span>
                    <span className="rounded-md bg-[#F3EDE1]/10 px-2 py-0.5 text-xs font-semibold text-[#F3EDE1]/75 uppercase">
                      {flag.stage}
                    </span>
                    {flag.compliance_tier === 1 && tier1Paused && (
                      <span className="rounded-md bg-[#E2B15A]/15 px-2 py-0.5 text-xs font-semibold text-[#E2B15A]">
                        Paused
                      </span>
                    )}
                    {isTier2 && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-[#C4654A]/20 px-2 py-0.5 text-xs font-semibold text-[#F2B8A6]">
                        <Lock className="h-3 w-3" aria-hidden="true" />
                        Legal Lock
                      </span>
                    )}
                  </div>
                  <p className="mt-1.5 text-xs leading-5 text-[#F3EDE1]/70">
                    {flag.description || "No description provided."}
                  </p>
                  <p className="mt-2 text-xs text-[#F3EDE1]/45">
                    Updated by {flag.updated_by} · {flag.updated_at}
                  </p>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={flag.enabled}
                  aria-label={`Toggle ${flag.key}`}
                  data-flag-toggle={flag.key}
                  disabled={disabled}
                  onClick={() => void handleToggle(flag)}
                  className={`inline-flex min-h-[44px] min-w-[76px] shrink-0 items-center justify-center rounded-xl border px-3 text-xs font-semibold transition ${
                    flag.enabled
                      ? "border-[#8FA584]/60 bg-[#273828] text-[#D7E4D2]"
                      : "border-[#E2B15A]/30 bg-[#141910] text-[#F3EDE1]/75"
                  } ${disabled ? "cursor-not-allowed opacity-50" : "hover:border-[#E2B15A]/65"}`}
                >
                  {busyKey === flag.key ? "..." : flag.enabled ? "ON" : "OFF"}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[430px] px-4 py-8 pb-10 sm:max-w-3xl sm:px-8">
      <Link
        href="/"
        className="inline-flex min-h-[44px] min-w-[44px] items-center gap-1.5 text-xs font-semibold text-[#E2B15A] hover:underline"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Back to Home
      </Link>

      <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-[0.1em] text-[#8FA584] uppercase">
            <Sliders className="h-3.5 w-3.5" aria-hidden="true" />
            Fail-Closed Feature Flags
          </p>
          <h1 className="mt-1 font-serif text-2xl font-semibold text-[#F6E7C8] sm:text-3xl">
            Owner Feature Controls
          </h1>
          <p className="mt-1.5 text-xs leading-5 text-[#F3EDE1]/70">
            All Wave 1 flags ship OFF. Tier 1 monetization remains paused and Tier 2 regulated features are hard-locked.
          </p>
        </div>

        {token && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadAdminFlags(token)}
              aria-label="Refresh feature flags"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-xl border border-[#E2B15A]/30 bg-[#1C2416] px-3 text-xs font-semibold text-[#E2B15A] hover:border-[#E2B15A]/60"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={handleLock}
              aria-label="Clear admin token"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-xl border border-[#F3EDE1]/15 bg-[#1C2416] px-3 text-xs font-semibold text-[#F3EDE1]/75 hover:border-[#F3EDE1]/35"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span>Lock</span>
            </button>
          </div>
        )}
      </div>

      {!token && (
        <form
          onSubmit={handleUnlock}
          data-state="empty"
          className="mt-6 space-y-4 rounded-2xl border border-[#E2B15A]/20 bg-[#1C2416]/85 p-5"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-[#F6E7C8]">
            <KeyRound className="h-4 w-4 text-[#E2B15A]" aria-hidden="true" />
            <span>Enter Admin Token</span>
          </div>
          <p className="text-xs leading-5 text-[#F3EDE1]/70">
            Stored in session memory only (never localStorage or URL params). Server fails closed with 503 when unset.
          </p>
          <label htmlFor="feature-admin-token" className="block">
            <span className="sr-only">Admin token</span>
            <input
              id="feature-admin-token"
              aria-label="Admin token"
              type="password"
              autoComplete="off"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder="FEATURE_ADMIN_TOKEN"
              className="min-h-[44px] w-full rounded-xl border border-[#F3EDE1]/15 bg-[#141910] px-3.5 text-sm text-[#F3EDE1] placeholder:text-[#F3EDE1]/62 focus:border-[#E2B15A] focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E2B15A]"
            />
          </label>
          <button
            type="submit"
            disabled={!tokenInput.trim()}
            className="inline-flex min-h-[44px] min-w-[44px] w-full items-center justify-center rounded-xl bg-[#E2B15A] px-4 text-xs font-semibold text-[#141910] transition hover:bg-[#ECC377] disabled:opacity-45"
          >
            Unlock Feature Controls
          </button>
        </form>
      )}

      {token && status === "loading" && (
        <div data-state="loading" className="mt-6 space-y-3" aria-busy="true">
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="h-24 animate-pulse rounded-2xl border border-[#E2B15A]/10 bg-[#1C2416]/60"
            />
          ))}
        </div>
      )}

      {token && status === "error" && (
        <div
          data-state="error"
          role="alert"
          className="mt-6 space-y-3 rounded-2xl border border-[#C4654A]/45 bg-[#3A241C] p-4 text-sm text-[#F3EDE1]"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F2B8A6]" aria-hidden="true" />
            <p className="text-xs leading-5">{pageErrorMessage(errorMessage || "ADMIN_LOAD_FAILED")}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void loadAdminFlags(token)}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[#E2B15A]/45 px-4 text-xs font-semibold text-[#E2B15A]"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={handleLock}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[#F3EDE1]/20 px-4 text-xs font-semibold text-[#F3EDE1]/80"
            >
              Change Token
            </button>
          </div>
        </div>
      )}

      {token && status === "empty" && (
        <div
          data-state="empty"
          className="mt-6 rounded-2xl border border-[#F3EDE1]/12 bg-[#1C2416]/70 p-5 text-center"
        >
          <p className="text-sm font-semibold text-[#F6E7C8]">No feature flags seeded</p>
          <p className="mt-1 text-xs leading-5 text-[#F3EDE1]/65">
            All unknown flags fail closed to OFF until a migration seeds them.
          </p>
        </div>
      )}

      {token && status === "success" && (
        <div data-state="success" className="mt-6 space-y-6">
          {actionError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-2xl border border-[#C4654A]/45 bg-[#3A241C] p-3.5 text-xs leading-5 text-[#F3EDE1]"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F2B8A6]" aria-hidden="true" />
              <span>{pageErrorMessage(actionError)}</span>
            </div>
          )}

          <section aria-label="Tier 0 — Utility and Craft" className="space-y-3">
            <h2 className="flex items-center gap-2 text-xs font-semibold tracking-[0.08em] text-[#8FA584] uppercase">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              Tier 0 — Utility &amp; Craft
            </h2>
            {renderFlagList(tier0, "Tier 0 utility")}
          </section>

          <section aria-label="Tier 1 — Monetization (Paused)" className="space-y-3">
            <h2 className="flex items-center gap-2 text-xs font-semibold tracking-[0.08em] text-[#E2B15A] uppercase">
              <Sliders className="h-4 w-4" aria-hidden="true" />
              Tier 1 — Monetization (Paused)
            </h2>
            {renderFlagList(tier1, "Tier 1 monetization")}
          </section>

          <section aria-label="Tier 2 — Regulated and Legal-Locked" className="space-y-3">
            <h2 className="flex items-center gap-2 text-xs font-semibold tracking-[0.08em] text-[#F2B8A6] uppercase">
              <Lock className="h-4 w-4" aria-hidden="true" />
              Tier 2 — Regulated / Legal-Locked
            </h2>
            {renderFlagList(tier2, "Tier 2 regulated")}
          </section>

          <section aria-label="Recent audit trail" className="space-y-3">
            <h2 className="flex items-center gap-2 text-xs font-semibold tracking-[0.08em] text-[#F3EDE1]/65 uppercase">
              <History className="h-4 w-4" aria-hidden="true" />
              Recent Audit Trail (Last 10)
            </h2>
            {recentAudit.length === 0 ? (
              <p className="rounded-xl border border-[#F3EDE1]/10 bg-[#1C2416]/50 px-4 py-3 text-xs text-[#F3EDE1]/60">
                No flag changes recorded yet.
              </p>
            ) : (
              <ul className="space-y-2">
                {recentAudit.map((entry) => (
                  <li
                    key={entry.id}
                    className="rounded-xl border border-[#F3EDE1]/10 bg-[#1C2416]/60 px-3.5 py-2.5 text-xs text-[#F3EDE1]/80"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-[#F6E7C8]">{entry.flag_key}</span>
                      <span className="rounded bg-[#F3EDE1]/10 px-2 py-0.5 font-mono text-xs">
                        {entry.previous_enabled ? "ON" : "OFF"} -&gt; {entry.new_enabled ? "ON" : "OFF"}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-[#F3EDE1]/55">
                      {entry.actor} · {entry.created_at}
                      {entry.reason ? ` · ${entry.reason}` : ""}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
