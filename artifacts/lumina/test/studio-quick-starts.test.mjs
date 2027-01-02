import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));

test("Community Time-Lock description says funds stay in the user's own Pi wallet", async () => {
  const version = fs.readdirSync(root + "node_modules/.pnpm").find((x) => x.startsWith("esbuild@"));
  assert.ok(version, "esbuild must be installed");
  const esbuild = createRequire(root + "node_modules/.pnpm/" + version + "/node_modules/esbuild/package.json")("esbuild");
  const result = await esbuild.build({
    entryPoints: [root + "artifacts/lumina/src/lib/studioQuickStarts.ts"],
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
    plugins: [{
      name: "studio-core",
      setup(build) {
        build.onResolve({ filter: /^@workspace\/studio-core$/ }, () => ({ path: root + "lib/studio-core/src/index.ts" }));
      },
    }],
  });
  const mod = { exports: {} };
  new Function("module", "exports", result.outputFiles[0].text)(mod, mod.exports);
  const template = mod.exports.PIONEER_QUICK_STARTS.find((item) => item.id === "community-time-lock");
  assert.ok(template);
  assert.equal(template.token.description, "Community token with a 30-day time lock. Funds stay in your own Pi wallet; PLU-Lumina never holds them.");
  assert.ok(template.token.description.length <= 280);
  assert.doesNotMatch(JSON.stringify(template), /escrow|custody/i);
  assert.equal(template.contract.lockupDays, "30");
});
