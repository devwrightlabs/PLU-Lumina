import { Router, type IRouter, type Request, type Response, type NextFunction } from "express";
import crypto from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, supportItemsTable, supportVotesTable } from "@workspace/db";
import { optionalAuth, type AuthedRequest } from "../lib/optional-auth";

const router: IRouter = Router();

const VALID_KINDS = new Set(["bug", "feature", "ticket"]);
const VALID_STATUSES = new Set(["open", "planned", "in_progress", "resolved", "closed"]);

function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function requireSupportAdmin(req: Request, res: Response, next: NextFunction): void {
  const configured = (process.env["SUPPORT_ADMIN_TOKEN"] ?? "").trim();
  if (!configured) {
    res.status(503).json({
      error: "Support admin triage is not configured on this environment.",
      code: "SUPPORT_ADMIN_NOT_CONFIGURED",
    });
    return;
  }

  const headerToken =
    typeof req.headers["x-support-admin-token"] === "string"
      ? req.headers["x-support-admin-token"].trim()
      : "";
  const authHeader = typeof req.headers["authorization"] === "string" ? req.headers["authorization"] : "";
  const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const supplied = headerToken || bearerToken;

  if (!supplied || !constantTimeEqual(supplied, configured)) {
    res.status(403).json({
      error: "Invalid or missing support admin token.",
      code: "FORBIDDEN",
    });
    return;
  }

  next();
}

function resolveVoterKey(req: AuthedRequest): string {
  if (req.luminaUser?.uid) return `pi:${req.luminaUser.uid}`;
  const bodyKey =
    req.body && typeof req.body === "object" && typeof (req.body as Record<string, unknown>).voterKey === "string"
      ? ((req.body as Record<string, unknown>).voterKey as string).trim()
      : "";
  const queryKey = typeof req.query["voterKey"] === "string" ? req.query["voterKey"].trim() : "";
  const headerKey = typeof req.headers["x-voter-key"] === "string" ? req.headers["x-voter-key"].trim() : "";
  const candidate = (bodyKey || queryKey || headerKey).slice(0, 120);
  if (candidate) return `guest:${candidate}`;
  const ipHash = crypto
    .createHash("sha256")
    .update(req.ip || "anonymous")
    .digest("hex")
    .slice(0, 24);
  return `ip:${ipHash}`;
}

function serializePublicItem(row: typeof supportItemsTable.$inferSelect, votedIds?: Set<string>) {
  return {
    id: row.id,
    kind: row.kind,
    visibility: row.visibility,
    title: row.title,
    body: row.body,
    status: row.status,
    author: row.ownerUsername || "Pioneer",
    upvotes: row.upvotes,
    voted: votedIds ? votedIds.has(row.id) : false,
    triageNote: row.triageNote ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function serializePrivateTicket(row: typeof supportItemsTable.$inferSelect) {
  return {
    id: row.id,
    kind: row.kind,
    visibility: row.visibility,
    title: row.title,
    body: row.body,
    status: row.status,
    ownerPiUid: row.ownerPiUid,
    ownerUsername: row.ownerUsername,
    triageNote: row.triageNote ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

// Public board — works unauthenticated, strictly excludes private tickets.
router.get("/support/items", optionalAuth, async (req: AuthedRequest, res: Response) => {
  const kindFilter = typeof req.query["kind"] === "string" ? req.query["kind"].trim() : "";
  const statusFilter = typeof req.query["status"] === "string" ? req.query["status"].trim() : "";

  const conditions = [eq(supportItemsTable.visibility, "public")];
  if (kindFilter && (kindFilter === "bug" || kindFilter === "feature")) {
    conditions.push(eq(supportItemsTable.kind, kindFilter));
  }
  if (statusFilter && VALID_STATUSES.has(statusFilter)) {
    conditions.push(eq(supportItemsTable.status, statusFilter));
  }

  const rows = await db
    .select()
    .from(supportItemsTable)
    .where(and(...conditions))
    .orderBy(desc(supportItemsTable.upvotes), desc(supportItemsTable.createdAt));

  const voterKey = resolveVoterKey(req);
  const votes = await db
    .select({ itemId: supportVotesTable.itemId })
    .from(supportVotesTable)
    .where(eq(supportVotesTable.voterKey, voterKey));
  const votedSet = new Set(votes.map((v) => v.itemId));

  res.json({
    items: rows.map((row) => serializePublicItem(row, votedSet)),
    supportEmail: "devwrightlabs@gmail.com",
  });
});

// Authenticated user's own private tickets.
router.get("/support/tickets", optionalAuth, async (req: AuthedRequest, res: Response) => {
  if (!req.luminaUser) {
    res.status(401).json({
      error: "Sign in with Pi to view your private support tickets.",
      code: "UNAUTHORIZED",
    });
    return;
  }

  const rows = await db
    .select()
    .from(supportItemsTable)
    .where(
      and(
        eq(supportItemsTable.visibility, "private"),
        eq(supportItemsTable.ownerPiUid, req.luminaUser.uid),
      ),
    )
    .orderBy(desc(supportItemsTable.createdAt));

  res.json({
    tickets: rows.map(serializePrivateTicket),
    supportEmail: "devwrightlabs@gmail.com",
  });
});

// Single item lookup with strict private ticket ownership guard (401 unauth, 403 wrong owner, 200 owner).
router.get("/support/items/:id", optionalAuth, async (req: AuthedRequest, res: Response) => {
  const id = String(req.params["id"] || "").trim();
  if (!id) {
    res.status(400).json({ error: "Item id is required", code: "BAD_REQUEST" });
    return;
  }

  const [item] = await db
    .select()
    .from(supportItemsTable)
    .where(eq(supportItemsTable.id, id))
    .limit(1);

  if (!item) {
    res.status(404).json({ error: "Support item not found", code: "NOT_FOUND" });
    return;
  }

  if (item.visibility === "private") {
    if (!req.luminaUser) {
      res.status(401).json({
        error: "Sign in with Pi to view this private ticket.",
        code: "UNAUTHORIZED",
      });
      return;
    }
    if (!item.ownerPiUid || item.ownerPiUid !== req.luminaUser.uid) {
      res.status(403).json({
        error: "You do not have permission to view this private ticket.",
        code: "FORBIDDEN",
      });
      return;
    }
    res.json({ item: serializePrivateTicket(item) });
    return;
  }

  res.json({ item: serializePublicItem(item) });
});

// Create public bug/feature or authenticated private ticket.
router.post("/support/items", optionalAuth, async (req: AuthedRequest, res: Response) => {
  const payload = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  const kind = typeof payload.kind === "string" ? payload.kind.trim().toLowerCase() : "feature";
  const requestedVisibility =
    typeof payload.visibility === "string" ? payload.visibility.trim().toLowerCase() : "";
  const title = typeof payload.title === "string" ? payload.title.trim() : "";
  const body = typeof payload.body === "string" ? payload.body.trim() : "";

  if (!VALID_KINDS.has(kind)) {
    res.status(400).json({ error: "kind must be bug, feature, or ticket", code: "VALIDATION_ERROR" });
    return;
  }
  if (title.length < 3 || title.length > 140) {
    res.status(400).json({ error: "Title must be between 3 and 140 characters", code: "VALIDATION_ERROR" });
    return;
  }
  if (body.length < 5 || body.length > 4000) {
    res.status(400).json({ error: "Details must be between 5 and 4,000 characters", code: "VALIDATION_ERROR" });
    return;
  }

  const visibility = kind === "ticket" || requestedVisibility === "private" ? "private" : "public";

  if (visibility === "private" && !req.luminaUser) {
    res.status(401).json({
      error: "Sign in with Pi to submit a private support ticket.",
      code: "UNAUTHORIZED",
    });
    return;
  }

  const id = `sup_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const now = new Date();

  const [created] = await db
    .insert(supportItemsTable)
    .values({
      id,
      kind,
      visibility,
      title,
      body,
      status: "open",
      ownerPiUid: req.luminaUser?.uid ?? null,
      ownerUsername: req.luminaUser?.username ?? (visibility === "public" ? "Community Pioneer" : null),
      upvotes: 0,
      triageNote: null,
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  res.status(201).json({
    item: visibility === "private" ? serializePrivateTicket(created) : serializePublicItem(created),
  });
});

// Upvote a public item with duplicate-vote protection.
router.post("/support/items/:id/upvote", optionalAuth, async (req: AuthedRequest, res: Response) => {
  const id = String(req.params["id"] || "").trim();
  if (!id) {
    res.status(400).json({ error: "Item id is required", code: "BAD_REQUEST" });
    return;
  }

  const [item] = await db
    .select()
    .from(supportItemsTable)
    .where(and(eq(supportItemsTable.id, id), eq(supportItemsTable.visibility, "public")))
    .limit(1);

  if (!item) {
    res.status(404).json({ error: "Public support item not found", code: "NOT_FOUND" });
    return;
  }

  const voterKey = resolveVoterKey(req);
  const inserted = await db
    .insert(supportVotesTable)
    .values({ itemId: id, voterKey })
    .onConflictDoNothing()
    .returning();

  if (inserted.length === 0) {
    res.json({ id, upvotes: item.upvotes, voted: true, alreadyVoted: true });
    return;
  }

  const [updated] = await db
    .update(supportItemsTable)
    .set({
      upvotes: sql`${supportItemsTable.upvotes} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(supportItemsTable.id, id))
    .returning();

  res.json({ id, upvotes: updated.upvotes, voted: true, alreadyVoted: false });
});

// Fail-closed admin triage: list all items (public + private).
router.get("/support/admin/items", requireSupportAdmin, async (_req: Request, res: Response) => {
  const rows = await db
    .select()
    .from(supportItemsTable)
    .orderBy(desc(supportItemsTable.createdAt));

  res.json({
    items: rows.map((row) =>
      row.visibility === "private" ? serializePrivateTicket(row) : serializePublicItem(row),
    ),
  });
});

// Fail-closed admin triage: update status / triage note.
router.patch("/support/admin/items/:id", requireSupportAdmin, async (req: Request, res: Response) => {
  const id = String(req.params["id"] || "").trim();
  const payload = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  const status = typeof payload.status === "string" ? payload.status.trim() : undefined;
  const triageNote =
    typeof payload.triageNote === "string" ? payload.triageNote.trim().slice(0, 1000) : undefined;

  if (status !== undefined && !VALID_STATUSES.has(status)) {
    res.status(400).json({ error: "Invalid status value", code: "VALIDATION_ERROR" });
    return;
  }

  const [existing] = await db
    .select()
    .from(supportItemsTable)
    .where(eq(supportItemsTable.id, id))
    .limit(1);

  if (!existing) {
    res.status(404).json({ error: "Support item not found", code: "NOT_FOUND" });
    return;
  }

  const [updated] = await db
    .update(supportItemsTable)
    .set({
      status: status ?? existing.status,
      triageNote: triageNote !== undefined ? triageNote : existing.triageNote,
      updatedAt: new Date(),
    })
    .where(eq(supportItemsTable.id, id))
    .returning();

  res.json({
    item:
      updated.visibility === "private"
        ? serializePrivateTicket(updated)
        : serializePublicItem(updated),
  });
});

export default router;
