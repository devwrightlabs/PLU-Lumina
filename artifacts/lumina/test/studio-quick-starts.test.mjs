import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(new URL("../../../lib/studio-core/package.json", import.meta.url));
require("tsx/cjs");
const { PIONEER_QUICK_STARTS } = require(fileURLToPath(new URL("../src/lib/studioQuickStarts.ts", import.meta.url)));

test("Studio quick-starts exclude time-lock, lockup and escrow templates", () => {
  const forbidden = /time.?lock|lockup|escrow/i;
  for (const template of PIONEER_QUICK_STARTS) {
    assert.notEqual(template.id, "community-time-lock");
    for (const text of [template.name, template.blurb, template.token.description]) {
      assert.doesNotMatch(text, forbidden);
    }
  }
});

test("Studio keeps the other quick-starts in their existing order", () => {
  assert.deepEqual(
    PIONEER_QUICK_STARTS.map(({ id, name, blurb }) => ({ id, name, blurb })),
    [
      { id: "merchant-loyalty", name: "Merchant Loyalty Points", blurb: "SHOPPTS · 1,000,000 supply" },
      { id: "creator-pass", name: "Creator Pass", blurb: "CREATOR · membership token" },
      { id: "event-ticket", name: "Event Ticket", blurb: "EVENTIX · fixed-cap pass" },
    ],
  );
});
