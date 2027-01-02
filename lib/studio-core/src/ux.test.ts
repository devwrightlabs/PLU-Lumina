import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { guideFromDescription } from "./guide";
import { STARTER_TEMPLATES } from "./templates";
import { dryRunLaunch, scoreTokenSafety } from "./trust";
import { DEFAULT_CONTRACT } from "./files";

describe("studio UX helpers", () => {
  it("ships five starter templates with safe defaults", () => {
    assert.equal(STARTER_TEMPLATES.length, 5);
    for (const template of STARTER_TEMPLATES) {
      assert.equal(template.contract.mintable, false);
      assert.equal(template.contract.freezable, false);
      assert.ok(template.token.code);
    }
  });

  it("guides a plain-English token description into live settings and code", () => {
    const guided = guideFromDescription({
      network: "testnet",
      message: "Create a rewards token called PIZZA with 1 million supply, 7 decimals, mint and burn, and a 30 day lockup",
      token: {},
      contract: DEFAULT_CONTRACT,
      history: [],
    });
    assert.equal(guided.applied, true);
    assert.equal(guided.token.code, "PIZZA");
    assert.equal(guided.token.supply, "1000000");
    assert.equal(guided.contract.decimals, "7");
    assert.equal(guided.contract.burnable, false);
    assert.ok(guided.warnings.some((warning) => warning.includes("burnable")));
    assert.equal(guided.contract.lockupDays, "30");
    assert.ok(guided.files?.["src/lib.rs"]?.includes("EXPERIMENTAL"));
  });

  it("scores safer toggles higher and dry-runs without spending Pi", () => {
    const token = STARTER_TEMPLATES[1]!.token;
    const safe = scoreTokenSafety(token, STARTER_TEMPLATES[1]!.contract);
    const risky = scoreTokenSafety(token, { ...DEFAULT_CONTRACT, mintable: true, freezable: true });
    assert.ok(safe.score > risky.score);
    const run = dryRunLaunch(token, STARTER_TEMPLATES[1]!.contract);
    assert.equal(run.sandbox, true);
    assert.equal(run.ok, true);
    assert.equal(run.steps.length, 4);
  });
});
