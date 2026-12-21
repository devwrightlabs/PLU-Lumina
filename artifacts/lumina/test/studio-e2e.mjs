import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

const REAL = "GCNCQ6RRVEERQXWGKB3XMRK6VGJRIHGT5UTDAAU6QEU5NL2AHFOJDYLC";

async function waitFor(url, attempts = 40) {
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url);
      if (res.ok || res.status === 404) return;
    } catch {
      // still booting
    }
    await delay(250);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

const api = spawn("pnpm", ["--filter", "@workspace/api-server", "exec", "tsx", "--tsconfig", "tsconfig.json", "src/index.ts"], {
  cwd: new URL("../../..", import.meta.url).pathname,
  env: { ...process.env, PORT: "4311", NODE_ENV: "test", LUMINA_JWT_SECRET: "lumina-e2e-test-secret-key-32x!", STUDIO_CHAIN_MODE: "sandbox", STUDIO_PRICE_MODE: "sandbox", STUDIO_TOML_MODE: "sandbox", PI_AUTH_MODE: "sandbox" },
  stdio: "pipe",
});

try {
  await waitFor("http://127.0.0.1:4311/healthz");
  const templates = await fetch("http://127.0.0.1:4311/studio/templates").then((r) => r.json());
  assert.equal(templates.templates.length, 5);

  const guide = await fetch("http://127.0.0.1:4311/studio/architect", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ mode: "guide", network: "testnet", message: "Make a loyalty token called SHOPPTS with 500000 supply and allow burn" }),
  }).then((r) => r.json());
  assert.equal(guide.token.code, "SHOPPTS");
  assert.ok(guide.files["src/lib.rs"].includes("burnable=true") || guide.contract.burnable === true);

  const inspect = await fetch("http://127.0.0.1:4311/studio/address/inspect", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ address: REAL.toLowerCase() }),
  }).then((r) => r.json());
  assert.equal(inspect.ok, true);

  console.log("studio e2e checks passed");
} finally {
  api.kill("SIGTERM");
}
