import test from "node:test";
import assert from "node:assert/strict";
import { friendlySignInError, PI_BROWSER_GUIDANCE, PiSignInError, safeSignInDetail } from "../src/lib/piSignInErrors.ts";

test("application sign-in errors map to fixed messages by code", () => {
  const error = new PiSignInError("PI_LOGIN_FAILED");
  error.message = "raw token=abc.def.ghi";
  assert.equal(friendlySignInError(error), "Pi sign-in didn't finish. You can keep working as a guest and try again.");
  for (const code of ["PI_SDK_UNAVAILABLE", "PI_AUTH_TIMEOUT", "PI_AUTH_CANCELLED"]) {
    assert.equal(friendlySignInError(new PiSignInError(code)), PI_BROWSER_GUIDANCE);
  }
});

test("external sign-in errors and stored messages always use fixed guidance", () => {
  const raw = "sign-in failed token=abc.def.ghi GCNCQ6RRVEERQXWGKB3XMRK6VGJRIHGT5UTDAAU6QEU5NL2AHFOJDYLC";
  const forged = Object.assign(new Error(raw), { code: "PI_LOGIN_FAILED" });
  for (const error of [new Error(raw), raw, forged, null, undefined, { message: raw }, new Error(PI_BROWSER_GUIDANCE)]) {
    assert.equal(friendlySignInError(error), PI_BROWSER_GUIDANCE);
  }
  assert.equal(safeSignInDetail(raw), null);
  assert.equal(safeSignInDetail(PI_BROWSER_GUIDANCE), null);
  assert.equal(safeSignInDetail(friendlySignInError(new PiSignInError("PI_LOGIN_FAILED"))), "Pi sign-in didn't finish. You can keep working as a guest and try again.");
});
