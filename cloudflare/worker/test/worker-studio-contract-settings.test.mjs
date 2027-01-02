import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import worker from "../dist/index.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const version = fs.readdirSync(root + "node_modules/.pnpm").find((x) => x.startsWith("esbuild@"));
const esbuild = createRequire(root + "node_modules/.pnpm/" + version + "/node_modules/esbuild/package.json")("esbuild");
const bundled = await esbuild.build({
  stdin: {
    contents: 'export { PIONEER_QUICK_STARTS } from "./artifacts/lumina/src/lib/studioQuickStarts.ts"; export { STARTER_TEMPLATES, buildContractKit } from "./lib/studio-core/src/index.ts";',
    resolveDir: root,
    loader: "ts",
  },
  bundle: true,
  write: false,
  platform: "node",
  format: "cjs",
  alias: { "@workspace/studio-core": root + "lib/studio-core/src/index.ts" },
});
const mod = { exports: {} };
new Function("module", "exports", bundled.outputFiles[0].text)(mod, mod.exports);
const { PIONEER_QUICK_STARTS, STARTER_TEMPLATES, buildContractKit } = mod.exports;

const aliases = ["/api/studio/contract-kit", "/studio/contract-kit"];

async function post(path, body) {
  const response = await worker.fetch(new Request("https://local.test" + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }), {});
  return { status: response.status, json: await response.json() };
}

function payload(contract) {
  return {
    network: "testnet",
    ...contract,
    lockupDays: contract.lockupDays === "none" ? "none" : Number(contract.lockupDays),
  };
}

for (const path of aliases) {
  for (const template of [...PIONEER_QUICK_STARTS.map((t) => ({ group: "quick-start", t })), ...STARTER_TEMPLATES.map((t) => ({ group: "starter", t }))]) {
    test(path + " forwards every setting for " + template.group + " " + template.t.id, async () => {
      const c = template.t.contract;
      const { status, json } = await post(path, payload(c));
      assert.equal(status, 200, JSON.stringify(json));
      assert.deepEqual(json.files, buildContractKit("testnet", c));
      const src = json.files["src/lib.rs"];
      assert.ok(src.includes("decimals=" + c.decimals));
      assert.ok(src.includes("mintable=" + c.mintable));
      assert.ok(src.includes("burnable=" + c.burnable));
      assert.ok(src.includes("freezable=" + c.freezable));
      assert.ok(src.includes("vesting_days=" + c.vestingDays));
      assert.ok(src.includes("fee_bps=" + c.feeBps));
      assert.ok(json.files["Cargo.toml"].includes('name = "' + c.name + '"'));
      assert.ok(src.includes('period_secs: ' + c.period) || src.includes("cooldown_secs: " + c.period));
      if (c.freezable) {
        assert.match(src, /pub fn set_frozen/);
        assert.match(src, /Frozen = 4/);
      } else {
        assert.doesNotMatch(src, /set_frozen|Frozen|"FRZ"|"FREEZE"/);
      }
      if (template.t.id === "community-time-lock") {
        assert.equal(c.freezable, true);
        assert.ok(src.includes("(30u64).checked_mul(86400)"));
      }
      const nested = await post(path, { network: "testnet", contract: c });
      assert.equal(nested.status, 200, JSON.stringify(nested.json));
      assert.deepEqual(nested.json.files, json.files);
    });
  }

  test(path + " forwards mintable, burnable, decimals, fees, and other custom values", async () => {
    const body = {
      network: "testnet",
      mode: "utility",
      name: "custom_vault",
      rate: 25,
      period: 3600,
      decimals: 0,
      mintable: true,
      burnable: true,
      freezable: false,
      vestingDays: 45,
      lockupDays: 7,
      feeBps: 250,
    };
    const { status, json } = await post(path, body);
    assert.equal(status, 200, JSON.stringify(json));
    const src = json.files["src/lib.rs"];
    assert.match(src, /decimals=0 mintable=true burnable=true freezable=false vesting_days=45 lockup_days=7 fee_bps=250/);
    assert.match(src, /reward_amount: 25_i128/);
    assert.match(src, /cooldown_secs: 3600/);
    assert.ok(src.includes('symbol_short!("DEC"), &0u32'));
    assert.ok(src.includes('symbol_short!("VEST"), &45u64'));
    assert.ok(src.includes('symbol_short!("FEE"), &250u32'));
    assert.equal((src.match(/if !true {/g) || []).length, 2);
    assert.doesNotMatch(src, /set_frozen/);
  });

  test(path + " rejects unknown fields with 422", async () => {
    for (const body of [
      { lockupDays: 30, unknown: true },
      { lockupDays: 30, freezble: true },
      { contract: { lockupDays: 30, extra: 1 } },
      { contract: { lockupDays: 30, network: "testnet" } },
    ]) {
      const result = await post(path, body);
      assert.equal(result.status, 422, JSON.stringify(body) + " -> " + JSON.stringify(result.json));
      assert.match(result.json.error, /Unknown field/);
    }
  });

  test(path + " rejects invalid types and out-of-range values", async () => {
    const invalid = [
      ["mintable", "true"], ["mintable", 1], ["burnable", "false"], ["burnable", null],
      ["freezable", "true"], ["freezable", 0], ["freezable", []],
      ["mode", "other"], ["mode", true],
      ["name", 12], ["name", ""], ["name", "Bad Name"], ["name", "a".repeat(65)],
      ["rate", 0], ["rate", -1], ["rate", 1.5], ["rate", true], ["rate", 1000000001],
      ["period", 0], ["period", "1e3"], ["period", 3650 * 86400 + 1],
      ["decimals", -1], ["decimals", 8], ["decimals", false],
      ["vestingDays", -1], ["vestingDays", 3651], ["vestingDays", {}],
      ["feeBps", -1], ["feeBps", 10001], ["feeBps", "abc"],
      ["lockupDays", 0], ["lockupDays", 3651], ["lockupDays", null], ["lockupDays", ""],
      ["network", "devnet"], ["network", "mainnet"], ["network", null],
      ["contract", null], ["contract", []], ["contract", "x"],
    ];
    for (const [field, value] of invalid) {
      const result = await post(path, { lockupDays: 30, [field]: value });
      assert.equal(result.status, 400, field + "=" + JSON.stringify(value) + " -> " + JSON.stringify(result.json));
    }
    for (const body of [null, [], "text"]) {
      assert.equal((await post(path, body)).status, 400);
    }
    assert.equal((await post(path, { lockupDays: 30, contract: { lockupDays: 30 } })).status, 400);
    assert.equal((await post(path, { mode: "subscription", lockupDays: 30, freezable: true })).status, 400);
  });
}
