-- Contract Studio tables. Idempotent for pglite bootstrap.

CREATE TABLE IF NOT EXISTS "studio_projects" (
  "id"          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id"     uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "name"        text NOT NULL DEFAULT 'My tokens',
  "created_at"  timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "studio_wallets" (
  "id"          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "project_id"  uuid NOT NULL REFERENCES "studio_projects"("id") ON DELETE CASCADE,
  "network"     text NOT NULL,
  "address"     text NOT NULL,
  "label"       text NOT NULL,
  "created_at"  timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "studio_tokens" (
  "id"                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "project_id"            uuid NOT NULL REFERENCES "studio_projects"("id") ON DELETE CASCADE,
  "network"               text NOT NULL,
  "code"                  text NOT NULL DEFAULT '',
  "issuer_name"           text NOT NULL DEFAULT '',
  "description"           text NOT NULL DEFAULT '',
  "image_url"             text NOT NULL DEFAULT '',
  "home_domain"           text NOT NULL DEFAULT '',
  "supply"                text NOT NULL DEFAULT '',
  "issuer_address"        text NOT NULL DEFAULT '',
  "distributor_address"   text NOT NULL DEFAULT '',
  "status"                text NOT NULL DEFAULT 'draft',
  "public_page"           boolean NOT NULL DEFAULT false,
  "contract_mode"         text NOT NULL DEFAULT 'utility',
  "contract_name"         text NOT NULL DEFAULT 'pi_utility_contract',
  "contract_rate"         text NOT NULL DEFAULT '10',
  "contract_period"       text NOT NULL DEFAULT '2592000',
  "created_at"            timestamptz NOT NULL DEFAULT now(),
  "updated_at"            timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "studio_token_versions" (
  "id"          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "token_id"    uuid NOT NULL REFERENCES "studio_tokens"("id") ON DELETE CASCADE,
  "version"     integer NOT NULL,
  "snapshot"    jsonb NOT NULL,
  "changes"     jsonb NOT NULL,
  "source"      text NOT NULL,
  "created_at"  timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "studio_checks" (
  "id"          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "token_id"    uuid NOT NULL REFERENCES "studio_tokens"("id") ON DELETE CASCADE,
  "kind"        text NOT NULL,
  "results"     jsonb NOT NULL,
  "all_passed"  boolean NOT NULL DEFAULT false,
  "checked_at"  timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "studio_alerts" (
  "id"           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "token_id"     uuid NOT NULL REFERENCES "studio_tokens"("id") ON DELETE CASCADE,
  "kind"         text NOT NULL,
  "message"      text NOT NULL,
  "muted"        boolean NOT NULL DEFAULT false,
  "opened_at"    timestamptz NOT NULL DEFAULT now(),
  "resolved_at"  timestamptz
);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "studio_ai_turns" (
  "id"          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id"     uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "token_id"    uuid REFERENCES "studio_tokens"("id") ON DELETE SET NULL,
  "provider"    text NOT NULL,
  "model"       text NOT NULL,
  "tokens_in"   integer NOT NULL DEFAULT 0,
  "tokens_out"  integer NOT NULL DEFAULT 0,
  "outcome"     text NOT NULL,
  "created_at"  timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "studio_tokens_project_idx" ON "studio_tokens" ("project_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "studio_wallets_project_idx" ON "studio_wallets" ("project_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "studio_versions_token_idx" ON "studio_token_versions" ("token_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "studio_checks_token_idx" ON "studio_checks" ("token_id", "checked_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "studio_alerts_token_idx" ON "studio_alerts" ("token_id", "resolved_at");
