import {
  pgTable,
  text,
  integer,
  timestamp,
  primaryKey,
} from "drizzle-orm/pg-core";

export const supportItemsTable = pgTable("support_items", {
  id: text("id").primaryKey(),
  kind: text("kind").notNull(), // 'bug' | 'feature' | 'ticket'
  visibility: text("visibility").notNull().default("public"), // 'public' | 'private'
  title: text("title").notNull(),
  body: text("body").notNull(),
  status: text("status").notNull().default("open"), // 'open' | 'planned' | 'in_progress' | 'resolved' | 'closed'
  ownerPiUid: text("owner_pi_uid"),
  ownerUsername: text("owner_username"),
  upvotes: integer("upvotes").notNull().default(0),
  triageNote: text("triage_note"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const supportVotesTable = pgTable(
  "support_votes",
  {
    itemId: text("item_id")
      .notNull()
      .references(() => supportItemsTable.id, { onDelete: "cascade" }),
    voterKey: text("voter_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.itemId, table.voterKey] })],
);

export const billingPaymentsTable = pgTable("billing_payments", {
  id: text("id").primaryKey(),
  paymentId: text("payment_id").notNull().unique(),
  txid: text("txid").notNull().unique(),
  piUid: text("pi_uid").notNull(),
  username: text("username").notNull(),
  planId: text("plan_id").notNull(),
  amountPi: text("amount_pi").notNull(),
  status: text("status").notNull().default("completed"),
  rail: text("rail").notNull(), // 'pi_live' | 'simulated_dev'
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const billingEntitlementsTable = pgTable("billing_entitlements", {
  piUid: text("pi_uid").primaryKey(),
  username: text("username").notNull(),
  planId: text("plan_id").notNull(),
  status: text("status").notNull().default("active"),
  lastPaymentId: text("last_payment_id").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export type SupportItem = typeof supportItemsTable.$inferSelect;
export type BillingPayment = typeof billingPaymentsTable.$inferSelect;
export type BillingEntitlement = typeof billingEntitlementsTable.$inferSelect;
