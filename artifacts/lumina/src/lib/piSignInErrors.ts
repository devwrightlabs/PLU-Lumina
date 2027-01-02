export const PI_BROWSER_GUIDANCE =
  "Open PLU-Lumina in the Pi Browser, then tap Sign in with Pi. This app never asks for your passphrase.";

const MESSAGES = {
  PI_SDK_UNAVAILABLE: PI_BROWSER_GUIDANCE,
  PI_AUTH_TIMEOUT: PI_BROWSER_GUIDANCE,
  PI_AUTH_CANCELLED: PI_BROWSER_GUIDANCE,
  PI_LOGIN_FAILED: "Pi sign-in didn't finish. You can keep working as a guest and try again.",
} as const;

export type PiSignInErrorCode = keyof typeof MESSAGES;

/** An error created by this app. Only these codes select a user-facing message. */
export class PiSignInError extends Error {
  readonly code: PiSignInErrorCode;
  constructor(code: PiSignInErrorCode) {
    super(MESSAGES[code]);
    this.name = "PiSignInError";
    this.code = code;
  }
}

export function friendlySignInError(error: unknown): string {
  if (error instanceof PiSignInError && Object.prototype.hasOwnProperty.call(MESSAGES, error.code)) {
    return MESSAGES[error.code];
  }
  return PI_BROWSER_GUIDANCE;
}

/** Re-check stored text before rendering it; anything unknown becomes the fixed guidance. */
export function safeSignInDetail(message: string | null | undefined): string | null {
  return message === MESSAGES.PI_LOGIN_FAILED ? MESSAGES.PI_LOGIN_FAILED : null;
}
