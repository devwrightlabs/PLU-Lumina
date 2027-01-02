import test from "node:test";
import assert from "node:assert/strict";
import { pageErrorMessage } from "../src/lib/pageErrors.ts";

test("page errors map known codes to fixed messages", () => {
  assert.equal(pageErrorMessage("STUDIO_ARCHITECT_FAILED"), "The Architect couldn't answer that. The form still works; try rephrasing.");
  assert.equal(pageErrorMessage("CHECKOUT_SIGNIN_REQUIRED"), "Sign in with Pi first to activate a non-custodial software plan.");
});

test("unknown page error values never expose raw text", () => {
  for (const value of ["QA_STUDIO_RAW internal failure token=secret", "STUDIO_ARCHITECT_FAILED token=secret", "__proto__", "constructor", "toString", "", null, undefined, new Error("raw secret"), { message: "raw secret" }]) {
    assert.equal(pageErrorMessage(value), "Something went wrong. Please try again.");
  }
});
