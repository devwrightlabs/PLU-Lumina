-- Cloudflare D1 (SQLite) migration for PLU-Lumina Support Hub & Non-Custodial Billing Foundation
CREATE TABLE IF NOT EXISTS support_items (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'public',
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  owner_pi_uid TEXT,
  owner_username TEXT,
  upvotes INTEGER NOT NULL DEFAULT 0,
  triage_note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_support_items_visibility ON support_items (visibility, upvotes DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_items_owner ON support_items (owner_pi_uid, created_at DESC);

CREATE TABLE IF NOT EXISTS support_votes (
  item_id TEXT NOT NULL REFERENCES support_items(id) ON DELETE CASCADE,
  voter_key TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (item_id, voter_key)
);

CREATE TABLE IF NOT EXISTS billing_payments (
  id TEXT PRIMARY KEY NOT NULL,
  payment_id TEXT NOT NULL UNIQUE,
  txid TEXT NOT NULL UNIQUE,
  pi_uid TEXT NOT NULL,
  username TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  amount_pi TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'completed',
  rail TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS billing_entitlements (
  pi_uid TEXT PRIMARY KEY NOT NULL,
  username TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  last_payment_id TEXT NOT NULL UNIQUE,
  expires_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
