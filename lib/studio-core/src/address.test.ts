import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { randomBytes } from "node:crypto";
import {
  chunkAddress,
  cleanAddressInput,
  encodeAccountAddress,
  inspectAddress,
  isValidPublicKey,
} from "./address";
import { formatAmount, isValidHomeDomain, isValidSupply, tomlString } from "./amount";
import { buildRunKit } from "./files";
import { containsSecretKey } from "./secrets";

const REAL = [
  "GCNCQ6RRVEERQXWGKB3XMRK6VGJRIHGT5UTDAAU6QEU5NL2AHFOJDYLC",
  "GBPIMUEJFYS7RT23QO2ACH2JMKGXLXZI4E5ACBSQMF32RKZ5H3SVNL5F",
  "GAGOOY3NKKNEXDOVKTKIP2AUCT6ZOQD4SMWAB54TSHTAXATLJSVVDJCZ",
  "GDFHN4ILDFEBM5YHW6MYOQIRNY3EQ7VV72IW3YIAZNXDW363SUAK7BBL",
];

describe("address safety", () => {
  it("real addresses from Pi and Stellar docs pass the checksum", () => {
    for (const a of REAL) assert.equal(inspectAddress(a).ok, true, a);
  });

  it("lowercase paste is uppercased and accepted", () => {
    const r = inspectAddress(REAL[0]!.toLowerCase());
    assert.equal(r.ok, true);
    assert.equal(r.value, REAL[0]);
  });

  it("spaces, line breaks, zero-width chars, NBSP and quotes are stripped", () => {
    const messy = '"' + chunkAddress(REAL[1]!).join(" ") + "\u200B\u00A0\n\".";
    const r = inspectAddress(messy);
    assert.equal(r.ok, true);
    assert.equal(r.value, REAL[1]);
  });

  it("secret key is detected and its value dropped", () => {
    const r = inspectAddress("S" + "A".repeat(55));
    assert.equal(r.kind, "secret");
    assert.equal(r.value, "");
    assert.equal(r.ok, false);
  });

  it("secret key hidden in whitespace is still caught", () => {
    assert.equal(inspectAddress("  s" + "b".repeat(55) + "\n").kind, "secret");
  });

  it("muxed M-address is rejected with its own message", () => {
    assert.equal(inspectAddress("M" + "A".repeat(68)).kind, "muxed");
  });

  it("contract C-address is rejected", () => {
    assert.equal(inspectAddress("C" + "A".repeat(55)).kind, "contract");
  });

  it("wrong first letter is rejected", () => {
    assert.match(inspectAddress("X" + REAL[0]!.slice(1)).message, /starts with G/);
  });

  it('digit 0 gets a "letter O" hint with its position', () => {
    const bad = REAL[0]!.slice(0, 9) + "0" + REAL[0]!.slice(10);
    const r = inspectAddress(bad);
    assert.equal(r.ok, false);
    assert.match(r.message, /Character 10/);
    assert.match(r.message, /letter O/);
  });

  it("short address reports partial progress", () => {
    const r = inspectAddress(REAL[0]!.slice(0, 55));
    assert.equal(r.kind, "partial");
    assert.match(r.message, /55 of 56/);
  });

  it("long address is rejected", () => {
    assert.match(inspectAddress(REAL[0]! + "A").message, /57 characters/);
  });

  it("every single-character substitution fails the checksum", () => {
    let caught = 0;
    let total = 0;
    for (let i = 1; i < 56; i++) {
      for (const ch of "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567") {
        if (ch === REAL[2]![i]) continue;
        total++;
        if (!inspectAddress(REAL[2]!.slice(0, i) + ch + REAL[2]!.slice(i + 1)).ok) caught++;
      }
    }
    assert.equal(caught, total, `${total - caught} typos slipped through`);
  });

  it("swapping two neighbouring characters fails the checksum", () => {
    for (let i = 1; i < 55; i++) {
      const a = REAL[3]!;
      if (a[i] === a[i + 1]) continue;
      const swapped = a.slice(0, i) + a[i + 1] + a[i] + a.slice(i + 2);
      assert.equal(inspectAddress(swapped).ok, false, `swap at ${i}`);
    }
  });

  it("encoder round-trips: 500 random demo addresses are valid G-addresses", () => {
    for (let i = 0; i < 500; i++) {
      const addr = encodeAccountAddress(randomBytes(32));
      assert.equal(addr.length, 56);
      assert.equal(addr[0], "G");
      assert.equal(isValidPublicKey(addr), true, addr);
    }
  });

  it("home domain rules: no scheme, no path, 32 characters max", () => {
    assert.equal(isValidHomeDomain("piwork-hackathon.example.com"), true);
    assert.equal(isValidHomeDomain("https://example.com"), false);
    assert.equal(isValidHomeDomain("example.com/token"), false);
    assert.equal(isValidHomeDomain("a".repeat(29) + ".com"), false);
    assert.equal(isValidHomeDomain("a".repeat(28) + ".com"), true);
  });

  it("supply bounds and formatting avoid scientific notation", () => {
    assert.equal(isValidSupply(1000000), true);
    assert.equal(isValidSupply(0), false);
    assert.equal(isValidSupply(1e12), false);
    assert.equal(isValidSupply(0.0000001), true);
    assert.equal(formatAmount(1e11), "100000000000");
    assert.equal(formatAmount(1.5), "1.5");
    assert.equal(formatAmount(0.0000001), "0.0000001");
  });

  it("TOML strings escape quotes, backslashes and newlines", () => {
    assert.equal(tomlString('a"b\\c\nd'), '"a\\"b\\\\c\\nd"');
  });

  it("cleanAddressInput uppercases and strips wrapping punctuation", () => {
    assert.equal(cleanAddressInput('  "gabc"  '), "GABC");
  });

  it("generated run kit never contains a secret-looking string", () => {
    const files = buildRunKit(
      "testnet",
      {
        code: "PIZZA",
        issuerName: "Pizza Points Co.",
        description: 'Pay "fees" in PIZZA.\nWorks with C:\\path too.',
        imageUrl: "https://pizzapoints.app/icon.png",
        homeDomain: "pizzapoints.app",
        supply: "1000000",
      },
      { issuer: REAL[0]!, distributor: REAL[1]! },
    );
    for (const content of Object.values(files)) {
      assert.equal(containsSecretKey(content), false);
    }
    assert.match(files["mint-token.js"], /process\.env\[name\]/);
    assert.match(files["pi.toml"], /Pay \\"fees\\"/);
  });
});
