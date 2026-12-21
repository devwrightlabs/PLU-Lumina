const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const ACCOUNT_VERSION_BYTE = 6 << 3;
const LOOKALIKE_HINTS: Record<string, string> = {
  "0": "the letter O",
  "1": "the letter I or L",
  "8": "the letter B",
};

export type AddressKind =
  | "empty"
  | "secret"
  | "muxed"
  | "contract"
  | "invalid"
  | "partial"
  | "public";

export interface AddressInspection {
  value: string;
  kind: AddressKind;
  ok: boolean;
  message: string;
}

function crc16Xmodem(bytes: Uint8Array): number {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

function base32Decode(text: string): Uint8Array | null {
  const out: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const ch of text) {
    const value = BASE32_ALPHABET.indexOf(ch);
    if (value === -1) return null;
    buffer = ((buffer << 5) | value) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((buffer >> bits) & 0xff);
    }
  }
  return Uint8Array.from(out);
}

function base32Encode(bytes: Uint8Array): string {
  let out = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = ((buffer << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32_ALPHABET[(buffer >> bits) & 31];
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(buffer << (5 - bits)) & 31];
  return out;
}

export function encodeAccountAddress(publicKeyBytes: Uint8Array): string {
  const payload = new Uint8Array(35);
  payload[0] = ACCOUNT_VERSION_BYTE;
  payload.set(publicKeyBytes, 1);
  const crc = crc16Xmodem(payload.subarray(0, 33));
  payload[33] = crc & 0xff;
  payload[34] = crc >> 8;
  return base32Encode(payload);
}

export function hasValidChecksum(address: string): boolean {
  const bytes = base32Decode(address);
  if (!bytes || bytes.length !== 35 || bytes[0] !== ACCOUNT_VERSION_BYTE) return false;
  const crc = crc16Xmodem(bytes.subarray(0, 33));
  return bytes[33] === (crc & 0xff) && bytes[34] === (crc >> 8);
}

export function cleanAddressInput(raw: unknown): string {
  return String(raw || "")
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, "")
    .replace(/\s+/g, "")
    .replace(/^["'`<(\[]+|["'`>)\].,;:]+$/g, "")
    .toUpperCase();
}

export function inspectAddress(raw: unknown): AddressInspection {
  const value = cleanAddressInput(raw);
  if (!value) return { value, kind: "empty", ok: false, message: "" };
  if (value[0] === "S" && value.length === 56) {
    return {
      value: "",
      kind: "secret",
      ok: false,
      message:
        "That was a secret key (it starts with S). Never paste one into a website: anyone who sees it controls the wallet. It was cleared and not kept. Paste the public address instead; it starts with G.",
    };
  }
  if (value[0] === "M" && value.length === 69) {
    return {
      value,
      kind: "muxed",
      ok: false,
      message:
        "That's a muxed address (it starts with M). Use the wallet's main address, which starts with G.",
    };
  }
  if (value[0] === "C" && value.length === 56) {
    return {
      value,
      kind: "contract",
      ok: false,
      message:
        "That's a contract address (it starts with C). Token wallets need an account address that starts with G.",
    };
  }
  if (value[0] !== "G") {
    return {
      value,
      kind: "invalid",
      ok: false,
      message: "A Pi wallet address starts with G. Copy it again from your Pi Wallet.",
    };
  }
  const badIndex = [...value].findIndex((ch) => !BASE32_ALPHABET.includes(ch));
  if (badIndex !== -1) {
    const ch = value[badIndex]!;
    const hint = LOOKALIKE_HINTS[ch] ? ` It may be ${LOOKALIKE_HINTS[ch]}.` : "";
    return {
      value,
      kind: "invalid",
      ok: false,
      message: `Character ${badIndex + 1} is "${ch}", which can't appear in a Pi address (only A–Z and 2–7).${hint}`,
    };
  }
  if (value.length < 56) {
    return {
      value,
      kind: "partial",
      ok: false,
      message: `${value.length} of 56 characters. Part of the address is missing.`,
    };
  }
  if (value.length > 56) {
    return {
      value,
      kind: "invalid",
      ok: false,
      message: `That's ${value.length} characters; a Pi address has exactly 56. Copy just the address.`,
    };
  }
  if (!hasValidChecksum(value)) {
    return {
      value,
      kind: "invalid",
      ok: false,
      message:
        "This address fails its built-in checksum, so at least one character is wrong. Copy it again straight from your Pi Wallet.",
    };
  }
  return { value, kind: "public", ok: true, message: "Checksum passed." };
}

export function isValidPublicKey(key: unknown): boolean {
  return inspectAddress(key).ok;
}

export function chunkAddress(address: string): string[] {
  return address.match(/.{1,4}/g) || [];
}

export function addressOr(value: string, placeholder: string): string {
  return isValidPublicKey(value) ? inspectAddress(value).value : placeholder;
}
