export type PiConnectionStatus = "idle" | "connecting" | "connected" | "error";

export interface PiUser {
  uid: string;
  username: string;
  walletAddress: string | null;
}

export interface PiSession {
  status: PiConnectionStatus;
  user: PiUser | null;
  luminaJwt: string | null;
  /** Sign-in guidance or the last error. Empty while idle or connected. */
  message?: string | null;
  /** Random id for this sign-in, used to tell a newer sign-in from an older one. */
  sessionId?: string;
  /** Time of this sign-in, in milliseconds. */
  signedInAt?: number;
}

export type StudioNetwork = "testnet" | "mainnet";
