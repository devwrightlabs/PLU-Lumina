import { useCallback, useEffect, useState } from "react";
import { Link } from "wouter";
import { apiJson } from "../lib/api";
import { safeErrorSummary } from "../lib/safeErrorLog";
import { pageErrorMessage, type PageErrorCode } from "../lib/pageErrors";
import { useLuminaStore } from "../lib/store";

interface PlanItem {
  id: "free" | "pro_monthly" | "studio_pack";
  name: string;
  pricePi: string;
  piAmount?: number;
  displayPricePi?: string;
  cadence: "free" | "monthly" | "one_time";
  tagline: string;
  features: string[];
  refundPolicy: string;
  rateSource?: "pegpay" | "fallback";
}

interface PlansResponse {
  plans: PlanItem[];
  rateSource?: "pegpay" | "fallback";
  quotedAt?: string;
  quoteProvider?: string;
  railReady: boolean;
  liveRailConfigured: boolean;
  nonCustodial: boolean;
  supportEmail: string;
}

function formatPlanPrice(plan: PlanItem): string {
  if (plan.cadence === "free") return "Free";
  if (plan.displayPricePi && plan.displayPricePi.trim().length > 0) return plan.displayPricePi;
  const suffix = plan.cadence === "monthly" ? " Pi / mo" : " Pi one-time";
  return `~${plan.pricePi}${suffix}`;
}

export function ProPage() {
  const { piSession } = useLuminaStore();
  const [data, setData] = useState<PlansResponse | null>(null);
  const [activePlanId, setActivePlanId] = useState<string>("free");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<PageErrorCode | null>(null);
  const [checkoutStatus, setCheckoutStatus] = useState<{ kind: "idle" | "busy" | "error" | "success"; message: string; errorCode?: PageErrorCode }>({
    kind: "idle",
    message: "",
  });

  const loadPlans = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const plansRes = await apiJson<PlansResponse>("/billing/plans");
      const plans = Array.isArray(plansRes?.plans) ? plansRes.plans : null;
      if (!plans) {
        setData(null);
        setError("PLANS_UNAVAILABLE");
        return;
      }
      setData({ ...plansRes, plans });
      if (piSession.status === "connected" && piSession.luminaJwt) {
        const ent = await apiJson<{ entitlement: { planId: string } }>("/billing/entitlement", {
          token: piSession.luminaJwt,
        });
        setActivePlanId(ent.entitlement?.planId || "free");
      }
    } catch (err) {
      console.error("[Lumina] Plans load failed:", safeErrorSummary(err));
      setError("PLANS_LOAD_FAILED");
    } finally {
      setLoading(false);
    }
  }, [piSession.status, piSession.luminaJwt]);

  useEffect(() => {
    void loadPlans();
  }, [loadPlans]);

  async function handleSelectPlan(planId: string) {
    if (piSession.status !== "connected" || !piSession.luminaJwt) {
      setCheckoutStatus({
        kind: "error",
        message: "",
        errorCode: "CHECKOUT_SIGNIN_REQUIRED",
      });
      return;
    }
    setCheckoutStatus({ kind: "busy", message: "Checking live Pi billing rail…" });
    try {
      const intent = await apiJson<{ planName: string; amountPi: string; rail: string }>("/billing/checkout", {
        method: "POST",
        token: piSession.luminaJwt,
        body: JSON.stringify({ planId }),
      });
      setCheckoutStatus({
        kind: "success",
        message: `Checkout ready for ${intent.planName} (~${intent.amountPi} Pi · ${intent.rail}). Complete payment in Pi Browser to activate.`,
      });
    } catch (err) {
      console.error("[Lumina] Checkout failed:", safeErrorSummary(err));
      setCheckoutStatus({
        kind: "error",
        message: "",
        errorCode: "CHECKOUT_FAILED",
      });
    }
  }

  return (
    <div className="mx-auto w-full max-w-[430px] px-4 py-8 sm:max-w-4xl sm:px-8 sm:pb-12">
      <Link href="/" className="inline-flex min-h-[44px] items-center gap-1 text-xs font-semibold text-[#E2B15A] hover:underline">
        ← Back to Home
      </Link>

      <div className="mt-4">
        <p className="text-xs font-semibold tracking-[0.1em] text-[#8FA584] uppercase">Non-Custodial Software Plans</p>
        <h1 className="mt-2 font-serif text-3xl font-semibold text-[#F6E7C8]">
          Lumina Pro &amp; Studio Add-Ons
        </h1>
        <p className="mt-2 text-sm leading-6 text-[#F3EDE1]/70">
          Optional software upgrades billed in Pi for power Pioneers and builders. PLU-Lumina never holds user funds, deposits, or wallets. Includes a 7-day refund policy on your first plan charge.
        </p>
        <p className="mt-2 text-xs leading-5 text-[#8FA584]">
          Live Pi pricing · Powered by PegPay
        </p>
      </div>

      {data && !data.railReady && (
        <div role="status" className="mt-6 rounded-2xl border border-[#E2B15A]/30 bg-[#262012] p-4 text-sm leading-6 text-[#F6E7C8]">
          <p className="font-semibold text-[#E2B15A]">Live Pi checkout is currently paused (fail-closed)</p>
          <p className="mt-1 text-xs leading-5 text-[#F3EDE1]/75">
            All core Shield, Contract Studio, Watchtower, and Receipt tools remain free today. Want early access when Lumina Pro opens?{" "}
            <Link href="/support" className="inline-flex min-h-[44px] items-center py-2 font-semibold text-[#E2B15A] underline">
              Join the waitlist in Support Hub →
            </Link>
          </p>
        </div>
      )}

      {loading && (
        <div data-state="loading" className="mt-6 grid gap-4 sm:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="rounded-2xl border border-[#E2B15A]/10 bg-[#1C2416]/70 p-5 space-y-3">
              <div className="skeleton-bar h-5 w-1/2" />
              <div className="skeleton-bar h-8 w-1/3" />
              <div className="skeleton-bar h-4 w-full" />
              <div className="skeleton-bar h-4 w-5/6" />
            </div>
          ))}
        </div>
      )}

      {!loading && error && (
        <div data-state="error" role="alert" className="mt-6 rounded-2xl border border-[#C4654A]/40 bg-[#3A241C] p-4 text-sm text-[#F3EDE1]">
          <p>{pageErrorMessage(error)}</p>
          <button type="button" onClick={() => void loadPlans()} className="mt-3 min-h-[44px] rounded-xl border border-[#E2B15A]/40 px-4 text-xs font-semibold text-[#E2B15A]">
            Retry
          </button>
        </div>
      )}

      {!loading && !error && data && (
        <div className="mt-6 grid gap-4 sm:grid-cols-3" data-state="success">
          {(Array.isArray(data.plans) ? data.plans : []).map((plan) => {
            const isCurrent = activePlanId === plan.id;
            return (
              <div
                key={plan.id}
                data-plan-id={plan.id}
                className={`flex flex-col justify-between rounded-2xl border p-5 ${
                  plan.id === "pro_monthly"
                    ? "border-[#E2B15A]/45 bg-[#1E2717]"
                    : "border-[#F3EDE1]/12 bg-[#1C2416]/75"
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-serif text-xl font-semibold text-[#F6E7C8]">{plan.name}</h2>
                    {isCurrent && (
                      <span className="rounded-md bg-[#8FA584]/20 px-2 py-0.5 text-xs font-semibold text-[#D7E4D2] uppercase">
                        Active
                      </span>
                    )}
                  </div>
                  <p
                    data-plan-price={plan.id}
                    className="mt-2 whitespace-nowrap text-xl font-bold tabular-nums text-[#E2B15A] lg:text-2xl"
                  >
                    {formatPlanPrice(plan)}
                  </p>
                  {plan.cadence !== "free" && (
                    <p className="mt-1 text-xs leading-4 text-[#8FA584]">
                      Live-quoted in Pi · Powered by PegPay
                    </p>
                  )}
                  <p className="mt-2 text-xs leading-5 text-[#F3EDE1]/70">{plan.tagline}</p>
                  <ul className="mt-4 space-y-2 text-xs leading-5 text-[#F3EDE1]/80">
                    {(Array.isArray(plan.features) ? plan.features : []).map((feat) => (
                      <li key={feat} className="flex items-start gap-2">
                        <span className="text-[#8FA584]" aria-hidden="true">✓</span>
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-6 space-y-2">
                  <p className="text-xs leading-4 text-[#F3EDE1]/70">{plan.refundPolicy}</p>
                  {plan.id === "free" ? (
                    <Link
                      href="/shield"
                      className="flex min-h-11 w-full items-center justify-center rounded-xl border border-[#F3EDE1]/20 text-xs font-semibold text-[#F6E7C8]"
                    >
                      Use Free Tools
                    </Link>
                  ) : (
                    <button
                      type="button"
                      disabled={isCurrent || checkoutStatus.kind === "busy"}
                      onClick={() => void handleSelectPlan(plan.id)}
                      className="min-h-11 w-full rounded-xl bg-[#E2B15A] px-4 text-xs font-semibold text-[#141910] disabled:opacity-50"
                    >
                      {isCurrent ? "Current Plan" : `Choose ${plan.name}`}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {checkoutStatus.kind !== "idle" && (
        <div
          role={checkoutStatus.kind === "error" ? "alert" : "status"}
          data-state={checkoutStatus.kind}
          className={`mt-6 rounded-2xl border p-4 text-sm leading-6 ${
            checkoutStatus.kind === "error"
              ? "border-[#C4654A]/40 bg-[#3A241C] text-[#F3EDE1]"
              : checkoutStatus.kind === "success"
                ? "border-[#8FA584]/40 bg-[#243226] text-[#D7E4D2]"
                : "border-[#E2B15A]/25 bg-[#1C2416] text-[#F6E7C8]"
          }`}
        >
          {checkoutStatus.kind === "error" ? pageErrorMessage(checkoutStatus.errorCode) : checkoutStatus.message}
        </div>
      )}

      {piSession.status !== "connected" && (
        <div className="mt-6 rounded-2xl border border-[#F3EDE1]/10 bg-[#1C2416]/70 p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs leading-5 text-[#F3EDE1]/70">
            Sign in with Pi to link a future Lumina Pro plan or Studio Pack to your account. Use the sign-in button at the top of the page.
          </p>
        </div>
      )}
    </div>
  );
}
