-- PLU-Lumina Wave 1A Fail-Closed Feature Flags (Cloudflare D1 / SQLite)
-- Matches /workspace/docs/FEATURE_FLAGS_SPEC.md v1.0.0 verbatim.
-- All Wave 1 starter flags ship enabled = 0. Zero Tier 2 DARE Act flags are seeded.

CREATE TABLE IF NOT EXISTS feature_flags (
  key TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  stage TEXT NOT NULL DEFAULT 'wave1' CHECK (stage IN ('draft', 'wave1', 'wave2', 'ga')),
  compliance_tier INTEGER NOT NULL DEFAULT 0 CHECK (compliance_tier IN (0, 1, 2)),
  requires_legal_signoff INTEGER NOT NULL DEFAULT 0 CHECK (requires_legal_signoff IN (0, 1)),
  legal_signoff_ref TEXT,
  description TEXT NOT NULL DEFAULT '',
  updated_by TEXT NOT NULL DEFAULT 'system',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (compliance_tier != 2 OR requires_legal_signoff = 1)
);

CREATE TABLE IF NOT EXISTS feature_flag_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  flag_key TEXT NOT NULL,
  previous_enabled INTEGER NOT NULL CHECK (previous_enabled IN (0, 1)),
  new_enabled INTEGER NOT NULL CHECK (new_enabled IN (0, 1)),
  actor TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (flag_key) REFERENCES feature_flags (key)
);

CREATE INDEX IF NOT EXISTS idx_feature_flag_audit_key_created
  ON feature_flag_audit (flag_key, created_at DESC);

-- Wave 1 starter flags for PLU-Lumina (max 3 inactive flags; all default OFF).
INSERT OR IGNORE INTO feature_flags (
  key, enabled, stage, compliance_tier, requires_legal_signoff, legal_signoff_ref, description, updated_by
) VALUES
  ('shield_batch_scan', 0, 'wave1', 0, 0, NULL, 'Batch-check multiple Pi addresses and links in Lumina Shield.', 'system'),
  ('watchlist_alerts', 0, 'wave1', 0, 0, NULL, 'In-app change indicators for watched Pi addresses on Watchtower.', 'system'),
  ('pro_alerts', 0, 'wave1', 1, 0, NULL, 'Paid Pro alert tier (paused until monetization unpauses).', 'system');
