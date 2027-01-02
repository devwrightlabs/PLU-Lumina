import { Router } from "express";
import type { Request, Response } from "express";

const router = Router();

// Removed deposit endpoints. Any method returns 410 Gone.
function gone(_req: Request, res: Response): void {
  res.status(410).json({ error: "Gone", code: "CUSTODY_REMOVED" });
}

router.all("/v1/payments/:id/approve", gone);
router.all("/v1/payments/:id/complete", gone);

export default router;
