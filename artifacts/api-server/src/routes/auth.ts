import { Router, type IRouter } from "express";
import jwt from "jsonwebtoken";
import { logger } from "../lib/logger";

const router: IRouter = Router();

/** Pi Platform identity. Trust only uid and username from GET /v2/me. */
function piMeUrl(): string {
  const configured = (process.env.PI_API_URL || process.env.PI_AUTH_ME_URL || "https://api.minepi.com").replace(/\/+$/, "");
  return configured.endsWith("/v2/me") ? configured : `${configured}/v2/me`;
}

function readTrustedPiIdentity(body: unknown): { uid: string; username: string } | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  const uid = record.uid;
  const username = record.username;
  if (typeof uid !== "string" || uid.length === 0) return null;
  if (typeof username !== "string" || username.length === 0) return null;
  return { uid, username };
}

async function verifyPiAccessToken(accessToken: string): Promise<{ uid: string; username: string } | null> {
  try {
    const piRes = await fetch(piMeUrl(), {
      method: "GET",
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
    if (!piRes.ok) {
      logger.warn({ status: piRes.status }, "Pi /v2/me rejected access token");
      return null;
    }
    const identity = readTrustedPiIdentity(await piRes.json());
    if (!identity) logger.warn("Pi /v2/me returned an untrusted payload");
    return identity;
  } catch (err) {
    logger.warn({ err }, "Pi /v2/me unreachable");
    return null;
  }
}

async function issuePiSession(req: { body: unknown }, res: { status: (n: number) => { json: (b: unknown) => void }; json: (b: unknown) => void }) {
  const raw = (req.body as { accessToken?: unknown } | null)?.accessToken;
  const accessToken = typeof raw === "string" ? raw.trim() : "";

  if (!accessToken) {
    res.status(400).json({ error: "accessToken is required" });
    return;
  }

  try {
    const piUser = await verifyPiAccessToken(accessToken);
    if (!piUser) {
      res.status(401).json({ error: "Pi Network could not verify the access token" });
      return;
    }

    const secret = process.env["LUMINA_JWT_SECRET"];
    if (!secret) {
      logger.error("LUMINA_JWT_SECRET is not set");
      res.status(500).json({ error: "Server misconfiguration" });
      return;
    }

    const luminaJwt = jwt.sign(
      { uid: piUser.uid, username: piUser.username },
      secret,
      { expiresIn: "24h", issuer: "lumina" },
    );

    res.json({ jwt: luminaJwt, uid: piUser.uid, username: piUser.username });
  } catch (err) {
    logger.error({ err }, "Pi auth endpoint error");
    res.status(502).json({ error: "Failed to contact Pi Network" });
  }
}

router.post("/v1/auth/pi", issuePiSession);
router.post("/pi/auth/v1/login", issuePiSession);

export default router;
