import {
  pgTable,
  text,
  boolean,
  smallint,
  bigserial,
  timestamp,
} from "drizzle-orm/pg-core";

export const featureFlagsTable = pgTable("feature_flags", {
  key: text("key").primaryKey(),
  enabled: boolean("enabled").notNull().default(false),
  stage: text("stage").notNull().default("wave1"), // 'draft' | 'wave1' | 'wave2' | 'ga'
  complianceTier: smallint("compliance_tier").notNull().default(0), // 0 | 1 | 2
  requiresLegalSignoff: boolean("requires_legal_signoff").notNull().default(false),
  legalSignoffRef: text("legal_signoff_ref"),
  description: text("description").notNull().default(""),
  updatedBy: text("updated_by").notNull().default("system"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const featureFlagAuditTable = pgTable("feature_flag_audit", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  flagKey: text("flag_key")
    .notNull()
    .references(() => featureFlagsTable.key),
  previousEnabled: boolean("previous_enabled").notNull(),
  newEnabled: boolean("new_enabled").notNull(),
  actor: text("actor").notNull(),
  reason: text("reason").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export type FeatureFlagRow = typeof featureFlagsTable.$inferSelect;
export type FeatureFlagAuditRow = typeof featureFlagAuditTable.$inferSelect;
