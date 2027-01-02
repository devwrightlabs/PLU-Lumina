const MESSAGES = {
  STUDIO_ARCHITECT_FAILED: "The Architect couldn't answer that. The form still works; try rephrasing.",
  STUDIO_CONTRACT_KIT_FAILED: "Could not generate the contract. Please select the template again.",
  STUDIO_ISSUER_FAILED: "Could not check the issuer wallet. Please try again.",
  STUDIO_DISTRIBUTOR_FAILED: "Could not check the distributor wallet. Please try again.",
  STUDIO_PROGRESS_FAILED: "Could not check progress. Please try again.",
  STUDIO_TOML_FAILED: "Could not check pi.toml. Please try again.",
  STUDIO_DOWNLOAD_FAILED: "Could not download the run kit. Please try again.",
  SUPPORT_BOARD_FAILED: "Could not load the public board.",
  SUPPORT_TICKETS_FAILED: "Could not load your private tickets.",
  SUPPORT_UPVOTE_FAILED: "Upvote failed. Please try again.",
  SUPPORT_SUBMIT_FAILED: "Submission failed. Please retry.",
  SUPPORT_SIGNIN_REQUIRED: "Sign in with Pi first to submit a private support ticket.",
  SUPPORT_TITLE_REQUIRED: "Please enter a title (at least 3 characters).",
  SUPPORT_DETAILS_REQUIRED: "Please include a few details (at least 5 characters).",
  PLANS_LOAD_FAILED: "Could not load plans.",
  PLANS_UNAVAILABLE: "Plans are unavailable right now.",
  CHECKOUT_SIGNIN_REQUIRED: "Sign in with Pi first to activate a non-custodial software plan.",
  CHECKOUT_FAILED: "Could not start checkout. Please try again.",
  HISTORY_LOAD_FAILED: "Couldn't load history.",
  HISTORY_EXPORT_FAILED: "Could not export receipts. Please try again.",
  SHIELD_FAILED: "Shield check failed.",
  SHIELD_UNRECOGNIZED: "Unrecognized address or URL format — paste a valid Pi wallet address (G...), https:// URL, or domain (e.g. example.com) to scan",
  SHIELD_EMPTY: "Paste an address, message, or URL first.",
  WATCHTOWER_FAILED: "Watchtower couldn't refresh.",
  ADMIN_LOAD_FAILED: "Could not load feature flags.",
  ADMIN_UPDATE_FAILED: "Could not update feature flag.",
  ADMIN_UNEXPECTED_PAYLOAD: "Admin endpoint returned an unexpected payload.",
  PORTFOLIO_LOAD_FAILED: "We couldn't load your portfolio. Check your connection and try again.",
} as const;

export type PageErrorCode = keyof typeof MESSAGES;

/** Only known application error codes select user-facing text. */
export function pageErrorMessage(code: unknown): string {
  if (typeof code === "string" && Object.prototype.hasOwnProperty.call(MESSAGES, code)) {
    return MESSAGES[code as PageErrorCode];
  }
  return "Something went wrong. Please try again.";
}
