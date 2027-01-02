// PLU-Lumina production Worker entry: existing auth/studio/intel routes
// plus Feature Flags + Support & Feedback Hub + Non-Custodial Billing routes (mounted before legacy requireAuth).
import legacy from "./legacy-worker.js";
import { handleStudio, isStudioPath } from "./studio-routes.js";
import { handleSupportBilling, isSupportOrBillingPath } from "./support-billing-routes.js";
import {
  handleFeatureFlags,
  isFeatureEnabled,
  isFeatureFlagsPath,
  requireFeature,
} from "./feature-flags-routes.js";

export { isFeatureEnabled, requireFeature };

// verifyJwt lives inside the legacy module; re-implement the same HS256 check here.
function b64uDecode(s) {
  const pad = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(pad + "=".repeat((4 - (pad.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
async function verifyJwt(token, secret) {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Malformed token");
  const [header, body, sig] = parts;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const valid = await crypto.subtle.verify("HMAC", key, b64uDecode(sig), new TextEncoder().encode(`${header}.${body}`));
  if (!valid) throw new Error("Invalid signature");
  const payload = JSON.parse(new TextDecoder().decode(b64uDecode(body)));
  if (payload.iss !== "lumina") throw new Error("Invalid issuer");
  if (typeof payload.exp === "number" && payload.exp < Math.floor(Date.now() / 1000)) throw new Error("Token expired");
  if (typeof payload.uid === "string" && payload.uid.startsWith("sandbox_")) throw new Error("Demo session is no longer valid");
  return payload;
}

function applyEnv(env) {
  globalThis.process ??= { env: {} };
  globalThis.process.env ??= {};
  for (const k of ["LLM_PROVIDER", "LLM_MODEL", "ANTHROPIC_API_KEY", "XAI_API_KEY", "STUDIO_CHAIN_MODE", "STUDIO_PRICE_MODE", "STUDIO_TOML_MODE", "LUMINA_SANDBOX"]) {
    if (typeof env[k] === "string") globalThis.process.env[k] = env[k];
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const rawPath = url.pathname;
    const apiPath = rawPath.startsWith("/api/") ? rawPath.slice(4) : rawPath;
    const isApi =
      rawPath.startsWith("/api/") ||
      rawPath.startsWith("/v1/") ||
      rawPath.startsWith("/studio/") ||
      rawPath.startsWith("/intel/") ||
      rawPath.startsWith("/support/") ||
      rawPath.startsWith("/billing/") ||
      rawPath.startsWith("/features") ||
      rawPath.startsWith("/admin/features") ||
      rawPath.startsWith("/pi/auth/");

    if (request.method === "OPTIONS" && isApi) {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Admin-Token, X-Support-Admin-Token, X-Voter-Key",
        },
      });
    }

    // The web app tries the App Studio path first, then falls back to /v1/auth/pi.
    if (request.method === "POST" && apiPath === "/pi/auth/v1/login") {
      const fwd = new Request(new URL("/api/v1/auth/pi", url.origin).toString(), request);
      return legacy.fetch(fwd, env, ctx);
    }

    if (isApi && isFeatureFlagsPath(apiPath)) {
      return handleFeatureFlags(request, env, apiPath);
    }

    if (isApi && isSupportOrBillingPath(apiPath)) {
      return handleSupportBilling(request, env, apiPath, url, verifyJwt);
    }

    if (isApi && isStudioPath(apiPath)) {
      applyEnv(env);
      return handleStudio(request, env, apiPath, url, verifyJwt);
    }

    return legacy.fetch(request, env, ctx);
  },
};
