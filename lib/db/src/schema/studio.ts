import {
  pgTable,
  text,
  timestamp,
  uuid,
  boolean,
  jsonb,
  integer,
} from "drizzle-orm/pg-core";
import { usersTable } from "./users";

export const studioProjectsTable = pgTable("studio_projects", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .references(() => usersTable.id, { onDelete: "cascade" })
    .notNull(),
  name: text("name").notNull().default("My tokens"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const studioWalletsTable = pgTable("studio_wallets", {
  id: uuid("id").primaryKey().defaultRandom(),
  projectId: uuid("project_id")
    .references(() => studioProjectsTable.id, { onDelete: "cascade" })
    .notNull(),
  network: text("network").notNull(),
  address: text("address").notNull(),
  label: text("label").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const studioTokensTable = pgTable("studio_tokens", {
  id: uuid("id").primaryKey().defaultRandom(),
  projectId: uuid("project_id")
    .references(() => studioProjectsTable.id, { onDelete: "cascade" })
    .notNull(),
  network: text("network").notNull(),
  code: text("code").notNull().default(""),
  issuerName: text("issuer_name").notNull().default(""),
  description: text("description").notNull().default(""),
  imageUrl: text("image_url").notNull().default(""),
  homeDomain: text("home_domain").notNull().default(""),
  supply: text("supply").notNull().default(""),
  issuerAddress: text("issuer_address").notNull().default(""),
  distributorAddress: text("distributor_address").notNull().default(""),
  status: text("status").notNull().default("draft"),
  publicPage: boolean("public_page").notNull().default(false),
  contractMode: text("contract_mode").notNull().default("utility"),
  contractName: text("contract_name").notNull().default("pi_utility_contract"),
  contractRate: text("contract_rate").notNull().default("10"),
  contractPeriod: text("contract_period").notNull().default("2592000"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const studioTokenVersionsTable = pgTable("studio_token_versions", {
  id: uuid("id").primaryKey().defaultRandom(),
  tokenId: uuid("token_id")
    .references(() => studioTokensTable.id, { onDelete: "cascade" })
    .notNull(),
  version: integer("version").notNull(),
  snapshot: jsonb("snapshot").notNull(),
  changes: jsonb("changes").notNull(),
  source: text("source").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const studioChecksTable = pgTable("studio_checks", {
  id: uuid("id").primaryKey().defaultRandom(),
  tokenId: uuid("token_id")
    .references(() => studioTokensTable.id, { onDelete: "cascade" })
    .notNull(),
  kind: text("kind").notNull(),
  results: jsonb("results").notNull(),
  allPassed: boolean("all_passed").notNull().default(false),
  checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
});

export const studioAlertsTable = pgTable("studio_alerts", {
  id: uuid("id").primaryKey().defaultRandom(),
  tokenId: uuid("token_id")
    .references(() => studioTokensTable.id, { onDelete: "cascade" })
    .notNull(),
  kind: text("kind").notNull(),
  message: text("message").notNull(),
  muted: boolean("muted").notNull().default(false),
  openedAt: timestamp("opened_at", { withTimezone: true }).notNull().defaultNow(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
});

export const studioAiTurnsTable = pgTable("studio_ai_turns", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").references(() => usersTable.id, { onDelete: "set null" }),
  tokenId: uuid("token_id").references(() => studioTokensTable.id, { onDelete: "set null" }),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  tokensIn: integer("tokens_in").notNull().default(0),
  tokensOut: integer("tokens_out").notNull().default(0),
  outcome: text("outcome").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
