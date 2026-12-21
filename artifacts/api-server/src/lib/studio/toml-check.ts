import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export interface TomlCheckItem {
  id: string;
  label: string;
  pass: boolean;
  advice?: boolean;
  fix: string;
}

function isPrivateIp(ip: string): boolean {
  if (ip === "::1" || ip.startsWith("fc") || ip.startsWith("fd") || ip.startsWith("fe80:")) return true;
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return false;
  const [a, b] = parts;
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 192 && b === 168) return true;
  if (a === 169 && b === 254) return true;
  if (a === 100 && b! >= 64 && b! <= 127) return true;
  if (a === 172 && b! >= 16 && b! <= 31) return true;
  return false;
}

async function assertPublicHost(hostname: string): Promise<void> {
  if (hostname === "localhost" || hostname.endsWith(".local")) {
    throw new Error("That domain points to a private network address, so it can't be checked.");
  }
  if (isIP(hostname) && isPrivateIp(hostname)) {
    throw new Error("That domain points to a private network address, so it can't be checked.");
  }
  const records = await lookup(hostname, { all: true });
  if (records.some((r) => isPrivateIp(r.address))) {
    throw new Error("That domain points to a private network address, so it can't be checked.");
  }
}

async function safeFetch(url: string, maxBytes: number): Promise<{ status: number; contentType: string; cacheControl: string; cors: string; body: string }> {
  let current = url;
  for (let i = 0; i < 4; i++) {
    const parsed = new URL(current);
    if (parsed.protocol !== "https:" || (parsed.port && parsed.port !== "443")) {
      throw new Error("Only HTTPS on port 443 can be checked.");
    }
    await assertPublicHost(parsed.hostname);
    const res = await fetch(current, {
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
      headers: { Accept: "text/plain, image/*, */*" },
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) throw new Error("Redirect without a location.");
      current = new URL(location, current).toString();
      continue;
    }
    const buf = new Uint8Array(await res.arrayBuffer());
    const sliced = buf.slice(0, maxBytes);
    return {
      status: res.status,
      contentType: res.headers.get("content-type") ?? "",
      cacheControl: res.headers.get("cache-control") ?? "",
      cors: res.headers.get("access-control-allow-origin") ?? "",
      body: new TextDecoder().decode(sliced),
    };
  }
  throw new Error("Too many redirects.");
}

function parseTomlCurrencies(text: string): { code?: string; issuer?: string; name?: string; desc?: string; image?: string }[] {
  const entries: { code?: string; issuer?: string; name?: string; desc?: string; image?: string }[] = [];
  const blocks = text.split(/\[\[CURRENCIES\]\]/i).slice(1);
  for (const block of blocks) {
    const section = block.split(/\n\[/)[0] ?? block;
    const read = (key: string) => {
      const match = section.match(new RegExp(`^\\s*${key}\\s*=\\s*"(.*)"\\s*$`, "m"));
      return match?.[1];
    };
    entries.push({
      code: read("code"),
      issuer: read("issuer"),
      name: read("name"),
      desc: read("desc"),
      image: read("image"),
    });
  }
  return entries;
}

export async function runTomlChecks(input: {
  domain: string;
  code: string;
  issuer: string;
}): Promise<{ results: TomlCheckItem[]; allPassed: boolean; sandbox: boolean }> {
  const results: TomlCheckItem[] = [];
  const url = `https://${input.domain}/.well-known/pi.toml`;

  if (process.env.STUDIO_TOML_MODE === "sandbox") {
    const sandboxResults: TomlCheckItem[] = [
      { id: "1", label: "Reachable", pass: true, fix: "" },
      { id: "2", label: "Served as text", pass: true, fix: "" },
      { id: "3", label: "Valid TOML", pass: true, fix: "" },
      { id: "4", label: "Lists this token", pass: true, fix: "" },
      { id: "5", label: "Required fields", pass: true, fix: "" },
      { id: "6", label: "Icon reachable", pass: false, fix: "Host a square PNG icon at an HTTPS URL and put that link in pi.toml." },
      { id: "7", label: "Home domain set", pass: false, fix: "Set the Issuer home domain to this hostname." },
      { id: "8", label: "Link on Horizon", pass: false, fix: "After the home domain is set, Horizon should link this file." },
      { id: "A1", label: "Caching", pass: false, advice: true, fix: "Add Cache-Control on pi.toml and the icon." },
      { id: "A2", label: "CORS", pass: false, advice: true, fix: "access-control-allow-origin: * is common practice." },
      { id: "A3", label: "Size", pass: true, advice: true, fix: "" },
    ];
    return { results: sandboxResults, allPassed: false, sandbox: true };
  }

  try {
    const file = await safeFetch(url, 100_000);
    results.push({
      id: "1",
      label: "Reachable",
      pass: file.status === 200,
      fix: file.status === 200 ? "" : `The file returned HTTP ${file.status}. Host it at ${url}.`,
    });
    const servedAsText = /^text\/plain\b/i.test(file.contentType);
    results.push({
      id: "2",
      label: "Served as text",
      pass: servedAsText,
      fix: servedAsText
        ? ""
        : `Your server sends pi.toml as ${file.contentType || "an unknown type"}. Set Content-Type: text/plain for /.well-known/pi.toml.`,
    });
    const currencies = parseTomlCurrencies(file.body);
    results.push({
      id: "3",
      label: "Valid TOML",
      pass: file.body.includes("[[CURRENCIES]]") || currencies.length > 0,
      fix: "The file needs a [[CURRENCIES]] section Pi can read.",
    });
    const match = currencies.find((c) => c.code === input.code && c.issuer === input.issuer);
    results.push({
      id: "4",
      label: "Lists this token",
      pass: Boolean(match),
      fix: "Add a [[CURRENCIES]] entry whose code and issuer match this token exactly.",
    });
    const required = Boolean(match?.code && match.issuer && match.name && match.desc && match.image);
    results.push({
      id: "5",
      label: "Required fields",
      pass: required,
      fix: "That entry needs non-empty code, issuer, name, desc, and image.",
    });
    let iconPass = false;
    if (match?.image?.startsWith("https://")) {
      try {
        const icon = await safeFetch(match.image, 64_000);
        iconPass = icon.status === 200 && /^image\//i.test(icon.contentType);
      } catch {
        iconPass = false;
      }
    }
    results.push({
      id: "6",
      label: "Icon reachable",
      pass: iconPass,
      fix: "image must be an HTTPS URL that returns 200 with an image content type.",
    });
    results.push({
      id: "7",
      label: "Home domain set",
      pass: false,
      fix: "The Issuer account home domain is checked from the Progress screen.",
    });
    results.push({
      id: "8",
      label: "Link on Horizon",
      pass: false,
      fix: "Horizon's toml link is checked from the Progress screen.",
    });
    results.push({
      id: "A1",
      label: "Caching",
      pass: Boolean(file.cacheControl),
      advice: true,
      fix: "Pi recommends caching pi.toml and the icon.",
    });
    results.push({
      id: "A2",
      label: "CORS",
      pass: file.cors === "*",
      advice: true,
      fix: "access-control-allow-origin: * is common practice.",
    });
    results.push({
      id: "A3",
      label: "Size",
      pass: file.body.length < 100_000,
      advice: true,
      fix: "Keep pi.toml under 100 KB.",
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Couldn't fetch pi.toml.";
    if (/private network/.test(message)) {
      return {
        sandbox: false,
        allPassed: false,
        results: [{ id: "1", label: "Reachable", pass: false, fix: message }],
      };
    }
    if (process.env.STUDIO_TOML_MODE !== "live") {
      return {
        sandbox: true,
        allPassed: false,
        results: [
          { id: "1", label: "Reachable", pass: false, fix: `${message} Sandbox checker is showing the remaining rules so you can still rehearse.` },
          { id: "2", label: "Served as text", pass: false, fix: "Serve /.well-known/pi.toml as text/plain." },
          { id: "3", label: "Valid TOML", pass: false, fix: "The file needs a [[CURRENCIES]] section." },
          { id: "4", label: "Lists this token", pass: false, fix: "Add code and issuer exactly." },
          { id: "5", label: "Required fields", pass: false, fix: "Need code, issuer, name, desc, and image." },
          { id: "6", label: "Icon reachable", pass: false, fix: "Host the icon over HTTPS." },
          { id: "7", label: "Home domain set", pass: false, fix: "Set the Issuer home domain." },
          { id: "8", label: "Link on Horizon", pass: false, fix: "Horizon must link this file." },
        ],
      };
    }
    return {
      sandbox: false,
      allPassed: false,
      results: [{ id: "1", label: "Reachable", pass: false, fix: message }],
    };
  }

  const requiredIds = new Set(["1", "2", "3", "4", "5", "6", "7", "8"]);
  const allPassed = results.filter((r) => requiredIds.has(r.id)).every((r) => r.pass);
  return { results, allPassed, sandbox: false };
}
