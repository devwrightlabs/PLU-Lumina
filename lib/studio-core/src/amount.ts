const MAX_STROOPS = 9223372036854775807n;
const MIN_STROOPS = 1n;

export function parseSupply(value: unknown): { ok: true; value: string } | { ok: false; message: string } {
  const raw = String(value ?? "").trim();
  if (!raw) {
    return {
      ok: false,
      message: "Supply must be between 0.0000001 and 922,337,203,685.4775807, with up to 7 decimals.",
    };
  }
  if (!/^\d+(\.\d{1,7})?$/.test(raw)) {
    return {
      ok: false,
      message: "Supply must be between 0.0000001 and 922,337,203,685.4775807, with up to 7 decimals.",
    };
  }
  const [whole, frac = ""] = raw.split(".");
  const stroops = BigInt(whole) * 10_000_000n + BigInt((frac + "0000000").slice(0, 7));
  if (stroops < MIN_STROOPS || stroops > MAX_STROOPS) {
    return {
      ok: false,
      message: "Supply must be between 0.0000001 and 922,337,203,685.4775807, with up to 7 decimals.",
    };
  }
  const normalizedFrac = (frac + "0000000").slice(0, 7).replace(/0+$/, "");
  return { ok: true, value: normalizedFrac ? `${BigInt(whole).toString()}.${normalizedFrac}` : BigInt(whole).toString() };
}

export function isValidSupply(value: unknown): boolean {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0.0000001 || value > 922337203685.4775807) return false;
    const asString = formatAmount(value);
    return parseSupply(asString).ok;
  }
  return parseSupply(value).ok;
}

export function formatAmount(value: unknown): string {
  if (typeof value === "string" && parseSupply(value).ok) {
    return parseSupply(value).ok ? (parseSupply(value) as { ok: true; value: string }).value : "0";
  }
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return "0";
  return n.toLocaleString("en-US", { useGrouping: false, maximumFractionDigits: 7 });
}

export function isValidHomeDomain(domain: unknown): boolean {
  const d = String(domain || "");
  return d.length > 3 && d.length <= 32 && d.includes(".") && /^[a-z0-9.-]+$/i.test(d);
}

export function tomlString(value: unknown): string {
  return (
    '"' +
    String(value)
      .replace(/\\/g, "\\\\")
      .replace(/"/g, '\\"')
      .replace(/\n/g, "\\n")
      .replace(/\r/g, "\\r")
      .replace(/\t/g, "\\t")
      .replace(/[\u0000-\u001F\u007F]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")) +
    '"'
  );
}
