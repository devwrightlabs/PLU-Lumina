const MESSAGES = {
  CONNECT_USERNAME_REQUIRED: "Please enter your Pi username.",
  CONNECT_AUTH_FAILED: "Could not authenticate with Pi. Check your username and try again.",
  CONNECT_UNAVAILABLE: "The connection service is unavailable right now. Please try again later.",
  CONNECT_FAILED: "Could not connect. Please try again.",
} as const;

export type ConnectErrorCode = keyof typeof MESSAGES;

const FALLBACK = "Something went wrong. Please try again.";

export class ConnectError extends Error {
  readonly code: ConnectErrorCode;
  readonly status: number;

  constructor(code: ConnectErrorCode, status: number) {
    super(connectErrorMessage(code));
    this.name = "ConnectError";
    this.code = code;
    this.status = status;
  }
}

export function connectErrorMessage(code: unknown): string {
  if (typeof code === "string" && Object.prototype.hasOwnProperty.call(MESSAGES, code)) {
    return MESSAGES[code as ConnectErrorCode];
  }
  return FALLBACK;
}

function isKnownCode(code: unknown): code is ConnectErrorCode {
  return typeof code === "string" && Object.prototype.hasOwnProperty.call(MESSAGES, code);
}

export function connectErrorCode(error: unknown): ConnectErrorCode | "UNKNOWN" {
  if (error instanceof ConnectError && isKnownCode(error.code)) return error.code;
  return "UNKNOWN";
}

/** Log only allowlisted codes and numeric HTTP status values. */
export function safeConnectErrorSummary(error: unknown): { code: ConnectErrorCode | "UNKNOWN"; status?: number } {
  const code = connectErrorCode(error);
  if (error instanceof ConnectError && typeof error.status === "number" && Number.isInteger(error.status) && error.status >= 100 && error.status <= 599) {
    return { code, status: error.status };
  }
  return { code };
}
