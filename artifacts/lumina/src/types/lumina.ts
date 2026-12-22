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
}

export type StudioNetwork = "testnet" | "mainnet";
