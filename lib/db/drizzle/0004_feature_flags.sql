CREATE TABLE IF NOT EXISTS "feature_flags" (
  "key" text PRIMARY KEY NOT NULL,
  "enabled" boolean DEFAULT false NOT NULL,
  "stage" text DEFAULT 'wave1' NOT NULL CHECK ("stage" IN ('draft', 'wave1', 'wave2', 'ga')),
  "compliance_tier" smallint DEFAULT 0 NOT NULL CHECK ("compliance_tier" IN (0, 1, 2)),
  "requires_legal_signoff" boolean DEFAULT false NOT NULL,
  "legal_signoff_ref" text,
  "description" text DEFAULT '' NOT NULL,
  "updated_by" text DEFAULT 'system' NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "chk_tier2_requires_legal" CHECK ("compliance_tier" <> 2 OR "requires_legal_signoff" = true)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "feature_flag_audit" (
  "id" bigserial PRIMARY KEY NOT NULL,
  "flag_key" text NOT NULL REFERENCES "feature_flags"("key"),
  "previous_enabled" boolean NOT NULL,
  "new_enabled" boolean NOT NULL,
  "actor" text NOT NULL,
  "reason" text DEFAULT '' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_feature_flag_audit_key_created"
  ON "feature_flag_audit" ("flag_key", "created_at" DESC);
--> statement-breakpoint
INSERT INTO "feature_flags" (
  "key", "enabled", "stage", "compliance_tier", "requires_legal_signoff", "legal_signoff_ref", "description", "updated_by"
) VALUES
  ('shield_batch_scan', false, 'wave1', 0, false, NULL, 'Batch-check multiple Pi addresses and links in Lumina Shield.', 'system'),
  ('watchlist_alerts', false, 'wave1', 0, false, NULL, 'In-app change indicators for watched Pi addresses on Watchtower.', 'system'),
  ('pro_alerts', false, 'wave1', 1, false, NULL, 'Paid Pro alert tier (paused until monetization unpauses).', 'system')
ON CONFLICT ("key") DO NOTHING;
