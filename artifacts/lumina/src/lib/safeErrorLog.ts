const REDACTED = "[REDACTED]";

export function redactSecrets(input: string): string {
  let text = input;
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
  return text;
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
