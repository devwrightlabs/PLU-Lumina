// Fake secrets used to verify redaction. None of these belong to a real wallet.
const words = "abandon ability able about above absent absorb abstract absurd abuse access accident abandon ability able about above absent absorb abstract absurd abuse access accident".split(" ");

export const phraseCases = [
  { name: "passphrase equals", input: "passphrase=fakePhrase33", secret: "fakePhrase33", suffix: "; done" },
  { name: "passphrase equals multiword", input: "PASSPHRASE=quiet river phrase", secret: "quiet river phrase", suffix: ", done" },
  { name: "JSON passphrase", input: '{"passphrase":"quiet river phrase","next":1}', secret: "quiet river phrase", suffix: " done" },
  { name: "passphrase colon", input: "passphrase: quiet river phrase", secret: "quiet river phrase", suffix: "; done" },
  { name: "single-quoted passphrase", input: "passphrase = 'quiet river phrase'", secret: "quiet river phrase", suffix: " done" },
  { name: "mnemonic equals", input: "mnemonic=hidden river words", secret: "hidden river words", suffix: "&done=1" },
  { name: "mnemonic colon", input: "Mnemonic: hidden river words", secret: "hidden river words", suffix: "; done" },
  { name: "seed phrase", input: "seed phrase: hidden river words", secret: "hidden river words", suffix: "; done" },
  { name: "seed_phrase", input: "seed_phrase=hidden river words", secret: "hidden river words", suffix: ", done" },
  { name: "seedPhrase", input: JSON.stringify({ seedPhrase: "hidden river words" }), secret: "hidden river words", suffix: " done" },
  { name: "recovery phrase", input: "recovery phrase = hidden river words", secret: "hidden river words", suffix: "; done" },
  { name: "recovery-phrase", input: "RECOVERY-PHRASE: hidden river words", secret: "hidden river words", suffix: ", done" },
  { name: "recoveryPhrase", input: JSON.stringify({ recoveryPhrase: "hidden river words" }), secret: "hidden river words", suffix: " done" },
  { name: "privateKey", input: "privateKey=hidden river words", secret: "hidden river words", suffix: "; done" },
  { name: "private_key", input: "private_key: hidden river words", secret: "hidden river words", suffix: "; done" },
  ...[12, 15, 18, 21, 24].map((n) => {
    const phrase = words.slice(0, n).join(" ");
    return { name: "standalone " + n + "-word mnemonic", input: "invalid input (" + phrase + ")", secret: phrase, suffix: "; done" };
  }),
];

export const normalMessages = [
  "PLU-Lumina could not display this page.",
  "PLU-Lumina couldn't display this page. Reloading the page or going back home should help.",
  "Could not restore saved session; continuing with in-memory state.",
  "Signed out here. Other open tabs may still be signed in until storage is available.",
  "Cannot read properties of undefined",
  "Failed to fetch: the network connection was lost before the request could finish",
  "the unexpected network interruption prevented the application from loading your portfolio details",
  "could not load the private support tickets because the network connection failed",
];
