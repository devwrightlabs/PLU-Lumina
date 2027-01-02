import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createHash } from "node:crypto";
import { BIP39_WORDS } from "../src/lib/bip39Words.ts";
import { redactSecrets, safeErrorSummary } from "../src/lib/safeErrorLog.ts";
import { pageErrorMessage } from "../src/lib/pageErrors.ts";

const words = [...BIP39_WORDS];

test("bundled BIP-39 English list has 2048 words from abandon to zoo", () => {
  assert.equal(BIP39_WORDS.size, 2048);
  assert.equal(words[0], "abandon");
  assert.equal(words.at(-1), "zoo");
  const canonical = words.join("\n") + "\n";
  assert.equal(createHash("sha256").update(canonical).digest("hex"), "2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda");
});

for (const count of [12, 24]) {
  test("redacts a " + count + "-word phrase made only of BIP-39 words", () => {
    const phrase = count === 12
      ? "abandon ability able about above absent absorb abstract absurd abuse access accident"
      : Array.from({ length: 24 }, (_, i) => words[100 + i * 37]).join(" ");
    assert.equal(phrase.split(" ").length, count);
    assert.ok(phrase.split(" ").every((word) => BIP39_WORDS.has(word)));
    assert.equal(redactSecrets(phrase), "[REDACTED]");
    assert.equal(safeErrorSummary(new Error("Invalid input: " + phrase)).message, "Invalid input: [REDACTED]");
  });
}

test("leaves a normal lowercase sentence and fixed UI messages unchanged", () => {
  const sentence = "the unexpected network interruption prevented the application from loading your portfolio details yesterday";
  assert.ok(sentence.split(" ").length >= 12);
  assert.ok(sentence.split(" ").some((word) => !BIP39_WORDS.has(word)));
  assert.equal(redactSecrets(sentence), sentence);

  const source = fs.readFileSync(new URL("../src/lib/pageErrors.ts", import.meta.url), "utf8");
  const fixed = [...source.matchAll(/^\s{2}([A-Z][A-Z0-9_]+):/gm)].map((m) => pageErrorMessage(m[1]));
  assert.ok(fixed.length > 10);
  fixed.push(
    "PLU-Lumina could not display this page.",
    "Could not restore saved session; continuing with in-memory state.",
    "Signed out here. Other open tabs may still be signed in until storage is available.",
    "Something went wrong. Please try again.",
  );
  for (const message of fixed) {
    assert.equal(redactSecrets(message), message);
    assert.equal(safeErrorSummary(new Error(message)).message, message);
  }
});

test("redacts everything after passphrase, mnemonic, seed, secret and private key", () => {
  for (const key of ["passphrase", "PASSPHRASE", "mnemonic", "MNEMONIC", "seed", "Seed", "secret", "SECRET", "private key", "private_key", "privateKey", "PRIVATE-KEY"]) {
    for (const separator of ["=", ": ", " ", " is "]) {
      const result = safeErrorSummary(new Error("Failure " + key + separator + "hidden river words, and more; trailing")).message;
      assert.ok(result.endsWith("[REDACTED]"), key + separator + " => " + result);
      for (const value of ["hidden", "river", "words", "more", "trailing"]) {
        assert.equal(result.includes(value), false, key + separator + " => " + result);
      }
    }
  }
});
