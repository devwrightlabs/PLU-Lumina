import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(new URL("../../../lib/studio-core/package.json", import.meta.url));
require("tsx/cjs");
const { PIONEER_QUICK_STARTS } = require(fileURLToPath(new URL("../src/lib/studioQuickStarts.ts", import.meta.url)));

test("Community Time-Lock quick-start shows the approved copy", () => {
  const matches = PIONEER_QUICK_STARTS.filter((template) => template.id === "community-time-lock");
  assert.equal(matches.length, 1);
  const template = matches[0];
  assert.equal(template.name, "Community Time-Lock");
  assert.equal(template.blurb, "TIMELOCK · claim after 30 days");
  assert.equal(template.token.description, "Tokens lock only after you transfer them to the generated contract; claims unlock 30 days after the contract is initialized. PLU-Lumina never holds or controls them. Unaudited — test on Testnet first.");
  assert.equal(template.contract.lockupDays, "30");
  assert.equal(template.contract.mintable, false);
  assert.equal(template.contract.burnable, false);
  assert.equal(template.contract.freezable, true);
  assert.equal(template.token.code, "TIMELOCK");
  assert.equal(template.token.supply, "1000000");
});

test("Studio quick-starts never mention escrow", () => {
  for (const template of PIONEER_QUICK_STARTS) {
    assert.doesNotMatch(JSON.stringify(template), /escrow/i);
  }
});

test("Studio keeps the other quick-starts in their existing order", () => {
  assert.deepEqual(
    PIONEER_QUICK_STARTS.filter(({ id }) => id !== "community-time-lock").map(({ id, name, blurb }) => ({ id, name, blurb })),
    [
      { id: "merchant-loyalty", name: "Merchant Loyalty Points", blurb: "SHOPPTS · 1,000,000 supply" },
      { id: "creator-pass", name: "Creator Pass", blurb: "CREATOR · membership token" },
      { id: "event-ticket", name: "Event Ticket", blurb: "EVENTIX · fixed-cap pass" },
    ],
  );
});
