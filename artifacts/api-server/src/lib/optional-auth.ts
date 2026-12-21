import type { Request, Response, NextFunction } from "express";
import { verifyJwt, type LuminaJwtPayload } from "./jwt";

export interface AuthedRequest extends Request {
  luminaUser?: LuminaJwtPayload;
}

export function optionalAuth(req: AuthedRequest, _res: Response, next: NextFunction): void {
  const auth = req.headers["authorization"];
  if (auth?.startsWith("Bearer ")) {
    try {
      req.luminaUser = verifyJwt(auth.slice(7));
    } catch {
      req.luminaUser = undefined;
    }
  }
  next();
}

export function requireStudioAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  optionalAuth(req, res, () => {
    if (!req.luminaUser) {
      res.status(401).json({ error: "Sign in with Pi to save this project.", code: "UNAUTHORIZED" });
      return;
    }
    next();
  });
}
