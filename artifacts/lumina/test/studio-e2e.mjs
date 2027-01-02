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
  assert.equal(guide.contract.burnable, false);
  assert.ok(guide.warnings.some((warning) => warning.includes("burnable")));

  const cases = {
    utility: { decimals: [0, 7], burnable: [true, false], vestingDays: [90, 0] },
    subscription: { decimals: [0, 7], mintable: [true, false], burnable: [true, false], freezable: [true, false], vestingDays: [90, 0], lockupDays: [30, "none"], feeBps: [100, 0] },
  };
  for (const path of ["/studio/contract-kit", "/api/studio/contract-kit"]) {
    const send = async (body) => {
      const response = await fetch("http://127.0.0.1:4311" + path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      return { status: response.status, json: await response.json() };
    };
    for (const [mode, fields] of Object.entries(cases)) {
      for (const [field, [changed, initial]] of Object.entries(fields)) {
        const bad = await send({ mode, lockupDays: "none", [field]: changed });
        assert.equal(bad.status, 422, path + " " + mode + " " + field + ": " + JSON.stringify(bad.json));
        const good = await send({ mode, lockupDays: "none", [field]: initial });
        assert.equal(good.status, 200, path + " " + mode + " default " + field + ": " + JSON.stringify(good.json));
      }
    }
    for (const template of templates.templates) {
      const result = await send({ network: "testnet", ...template.contract });
      assert.equal(result.status, 200, path + " " + template.id + ": " + JSON.stringify(result.json));
    }
  }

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
