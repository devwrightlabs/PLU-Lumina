export type PiSessionStatus = "idle" | "connecting" | "connected" | "error";

export interface PiUser {
  uid: string;
  username: string;
}

export interface PiSession {
  status: PiSessionStatus;
  user: PiUser | null;
  luminaJwt: string | null;
}
