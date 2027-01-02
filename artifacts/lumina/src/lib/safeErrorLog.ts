import { BIP39_WORDS } from "./bip39Words.ts";

const REDACTED = "[REDACTED]";

const PHRASE_FIELD = /((?:\\*["'])?[\w-]*(?:pass[-_ ]?phrases?|mnemonics?(?:[-_ ]?phrase)?|(?:seed|recovery|secret)[-_ ]?(?:phrases?|words?)|private[-_ ]?key)[\w-]*(?:\\*["'])?\s*(?::|=|%3[dD])\s*)/gi;

/** End index (exclusive) of one field value, including quoted values and arrays. */
function phraseValueEnd(text: string, start: number): number {
  if (start >= text.length) return start;
  const escaped = /^\\+(["'])/.exec(text.slice(start, start + 10));
  if (escaped) {
    const close = escaped[0];
    const end = text.indexOf(close, start + close.length);
    return end < 0 ? text.length : end + close.length;
  }
  const first = text[start];
  if (first === '"' || first === "'" || first.charCodeAt(0) === 96) {
    for (let i = start + 1; i < text.length; i++) {
      if (text[i] === "\\") {
        i++;
        continue;
      }
      if (text[i] === first) return i + 1;
    }
    return text.length;
  }
  if (first === "[" || first === "{") {
    if (text.startsWith(REDACTED, start)) return start + REDACTED.length;
    let depth = 0;
    let quote = "";
    for (let i = start; i < text.length; i++) {
      const c = text[i];
      if (quote) {
        if (c === "\\") i++;
        else if (c === quote) quote = "";
      } else if (c === '"' || c === "'") quote = c;
      else if (c === "[" || c === "{") depth++;
      else if (c === "]" || c === "}") {
        depth--;
        if (depth === 0) return i + 1;
      }
    }
    return text.length;
  }
  let end = start;
  while (end < text.length) {
    const c = text[end];
    if (c === "," || c === ";" || c === "&" || c === "\n" || c === "\r" || c === "}" || c === "]" || c === '"') break;
    end++;
  }
  while (end > start && /\s/.test(text[end - 1])) end--;
  return end;
}

function redactPhraseFields(text: string): string {
  let out = "";
  let cursor = 0;
  PHRASE_FIELD.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = PHRASE_FIELD.exec(text)) !== null) {
    const start = PHRASE_FIELD.lastIndex;
    const end = phraseValueEnd(text, start);
    if (end <= start) continue;
    out += text.slice(cursor, start) + REDACTED;
    cursor = end;
    PHRASE_FIELD.lastIndex = end;
  }
  return out + text.slice(cursor);
}

const MNEMONIC_LENGTHS = new Set([12, 15, 18, 21, 24]);

function redactRecoveryPhrases(text: string): string {
  // Standalone recovery phrases made entirely of words from the official BIP-39 English list.
  const words = [...text.matchAll(/[^\s]+/g)];
  let out = "";
  let cursor = 0;
  let run: { start: number; end: number }[] = [];

  const flush = () => {
    if (MNEMONIC_LENGTHS.has(run.length)) {
      const start = run[0].start;
      const end = run[run.length - 1].end;
      out += text.slice(cursor, start) + REDACTED;
      cursor = end;
    }
    run = [];
  };

  for (const m of words) {
    const index = m.index ?? 0;
    const token = m[0];
    // Allow surrounding quotes or brackets and a final punctuation mark.
    const match = /^([("'[{]*)([a-z]+)([^a-z]*)$/.exec(token);
    if (match && /[^)"']}.,;:!?|]/.test(match[3])) {
      flush();
      continue;
    }
    if (!match || !BIP39_WORDS.has(match[2])) {
      flush();
      continue;
    }
    if (match[1] && run.length) flush();
    const start = index + match[1].length;
    run.push({ start, end: start + match[2].length });
    if (match[3]) flush();
  }
  flush();
  return out + text.slice(cursor);
}

const SENSITIVE_KEYWORD = /pass[-_ ]?phrase|mnemonic|seed|secret|private[-_ ]?key/i;

/** Redacts everything following a keyword that introduces a wallet or account secret. */
function redactAfterKeyword(text: string): string {
  const match = SENSITIVE_KEYWORD.exec(text);
  if (!match || match.index === undefined) return text;
  let end = match.index + match[0].length;
  // Keep the rest of a field name, such as seed_phrase, seedPhrase or "seed phrase".
  const direct = /^[\w-]*/.exec(text.slice(end))?.[0] ?? "";
  end += direct.length;
  if (!direct) {
    const extra = /^[-_ ](?:phrases?|words|word)\b/i.exec(text.slice(end));
    if (extra) end += extra[0].length;
  }
  const separator = /^(?:\\*["'])?\s*(?::|=|%3[dD])?\s*/.exec(text.slice(end));
  if (separator) end += separator[0].length;
  if (end >= text.length) return text;
  return text.slice(0, end) + REDACTED;
}

export function redactSecrets(input: string): string {
  let text = redactPhraseFields(input);
  text = redactRecoveryPhrases(text);
  // Credentials embedded in URLs.
  text = text.replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+:[^\s/@]+@/gi, "$1" + REDACTED + "@");
  // JSON Web Tokens.
  text = text.replace(/\beyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]*)?/g, REDACTED);
  // Authorization schemes.
  text = text.replace(/\b(Bearer|Basic)\s+(?:\[[^\]]*\]|[^\s,;"'}]+)/gi, "$1 " + REDACTED);
  // Named secret fields, including JSON, query strings and assignments.
  text = text.replace(
    /((?:["']?)(?:[\w-]*(?:token|secret|password|passwd|authorization|jwt|api[_-]?key|cookie|credential|private[_-]?key)[\w-]*)(?:["']?)\s*(?::|=|%3[dD])\s*)("[^"]*"|'[^']*'|\{[^}]*\}|\[[^\]]*\]|[^\s,;&}]+)/gi,
    "$1" + REDACTED,
  );
  // Long hexadecimal, base64 and base64url values.
  text = text.replace(/[A-Za-z0-9+/_-]{20,}={0,2}/g, REDACTED);
  return redactAfterKeyword(text);
}

function asText(value: unknown, fallback: string): string {
  try {
    if (typeof value === "string") return value;
    if (value == null) return fallback;
    if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") return String(value);
    return fallback;
  } catch {
    return fallback;
  }
}

export function safeErrorSummary(error: unknown, componentStack?: unknown): { name: string; message: string; componentStack: string } {
  let name = "Error";
  let message = "Unknown error";
  try {
    if (typeof error === "string") {
      name = "NonError";
      message = error;
    } else if (error !== null && (typeof error === "object" || typeof error === "function")) {
      const e = error as { name?: unknown; message?: unknown };
      name = asText(e.name, "Error");
      message = asText(e.message, "Non-error value thrown");
    } else {
      name = "NonError";
      message = asText(error, "Non-error value thrown");
    }
  } catch {
    name = "Error";
    message = "Unreadable error";
  }

  const components: string[] = [];
  if (typeof componentStack === "string") {
    for (const line of componentStack.split("\n")) {
      const match = line.match(/^\s*(?:at|in)\s+([A-Za-z_$][\w$.-]*)/);
      if (match) components.push("at " + redactSecrets(match[1]));
    }
  }

  return {
    name: redactSecrets(name).slice(0, 100),
    message: redactSecrets(message).slice(0, 1000),
    componentStack: components.join("\n"),
  };
}

export function logSafeError(error: unknown, componentStack?: unknown): void {
  console.error("PLU-Lumina could not display this page.", safeErrorSummary(error, componentStack));
}

let browserErrorLoggingInstalled = false;

/**
 * Logs uncaught errors and unhandled rejections that never reach React, once each and redacted.
 * preventDefault stops the browser from also printing the raw error to the console.
 * React reports the errors it handles through the root callbacks in main.tsx, not through these events.
 */
export function installBrowserErrorLogging(target: Window | undefined = typeof window !== "undefined" ? window : undefined): void {
  if (browserErrorLoggingInstalled || !target || typeof target.addEventListener !== "function") return;
  browserErrorLoggingInstalled = true;
  target.addEventListener("error", (event) => {
    const e = event as ErrorEvent;
    // Resource load failures (images, scripts) carry no error and are not application errors.
    if (!e.error && !e.message) return;
    logSafeError(e.error ?? e.message);
    event.preventDefault();
  });
  target.addEventListener("unhandledrejection", (event) => {
    logSafeError((event as PromiseRejectionEvent).reason);
    event.preventDefault();
  });
}
