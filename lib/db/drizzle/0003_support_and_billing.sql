CREATE TABLE IF NOT EXISTS "support_items" (
  "id" text PRIMARY KEY NOT NULL,
  "kind" text NOT NULL,
  "visibility" text DEFAULT 'public' NOT NULL,
  "title" text NOT NULL,
  "body" text NOT NULL,
  "status" text DEFAULT 'open' NOT NULL,
  "owner_pi_uid" text,
  "owner_username" text,
  "upvotes" integer DEFAULT 0 NOT NULL,
  "triage_note" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_support_items_visibility" ON "support_items" ("visibility", "upvotes" DESC, "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_support_items_owner" ON "support_items" ("owner_pi_uid", "created_at" DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "support_votes" (
  "item_id" text NOT NULL REFERENCES "support_items"("id") ON DELETE CASCADE,
  "voter_key" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("item_id", "voter_key")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "billing_payments" (
  "id" text PRIMARY KEY NOT NULL,
  "payment_id" text NOT NULL UNIQUE,
  "txid" text NOT NULL UNIQUE,
  "pi_uid" text NOT NULL,
  "username" text NOT NULL,
  "plan_id" text NOT NULL,
  "amount_pi" text NOT NULL,
  "status" text DEFAULT 'completed' NOT NULL,
  "rail" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "billing_entitlements" (
  "pi_uid" text PRIMARY KEY NOT NULL,
  "username" text NOT NULL,
  "plan_id" text NOT NULL,
  "status" text DEFAULT 'active' NOT NULL,
  "last_payment_id" text NOT NULL UNIQUE,
  "expires_at" timestamp with time zone,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
