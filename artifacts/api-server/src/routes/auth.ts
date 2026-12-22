import { Router, type IRouter } from "express";
import jwt from "jsonwebtoken";
import { logger } from "../lib/logger";

const router: IRouter = Router();

/** Pi platform login. Trust only sessionToken, uid, and username from this response. */
const PI_PLATFORM_LOGIN = "https://backend.appstudio-u7cm9zhmha0ruwv8.piappengine.com/pi/auth/v1/login";

function readTrustedPiIdentity(body: unknown): { uid: string; username: string } | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  const sessionToken = record.sessionToken;
  const uid = record.uid;
  const username = record.username;
  if (typeof sessionToken !== "string" || sessionToken.length === 0) return null;
  if (typeof uid !== "string" || uid.length === 0) return null;
  if (typeof username !== "string" || username.length === 0) return null;
  return { uid, username };
}

async function verifyPiAccessToken(accessToken: string): Promise<{ uid: string; username: string } | null> {
  const allowSandbox =
    process.env.PI_AUTH_MODE === "sandbox" ||
    process.env.NODE_ENV === "test" ||
    process.env.NODE_ENV === "development";
  if (allowSandbox && accessToken.startsWith("sandbox:")) {
    const [, uid, username] = accessToken.split(":");
    if (uid && username) return { uid, username };
  }

  try {
    const piRes = await fetch(PI_PLATFORM_LOGIN, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ accessToken }),
      signal: AbortSignal.timeout(8000),
    });
    if (piRes.ok) {
      const identity = readTrustedPiIdentity(await piRes.json());
      if (identity) return identity;
      logger.warn("Pi platform login returned an untrusted payload");
    } else {
      logger.warn({ status: piRes.status }, "Pi platform login rejected access token");
    }
  } catch (err) {
    logger.warn({ err }, "Pi platform login unreachable");
  }

  return null;
}

async function issuePiSession(req: { body: unknown }, res: { status: (n: number) => { json: (b: unknown) => void }; json: (b: unknown) => void }) {
  const { accessToken } = req.body as { accessToken?: string };

  if (!accessToken || typeof accessToken !== "string") {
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
