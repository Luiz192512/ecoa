-- Hub: posts, one variant per account they go to, the media they carry, and the automations a post starts.
-- A post is what the owner writes once; a variant is that post on one account (its own caption and options).
-- remote_ref is saved before the final publish call, so a retry polls status() instead of posting again;
-- publish_key is unique, so the same queue message can never create a second variant row.
CREATE TABLE IF NOT EXISTS hub_posts (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES hub_workspaces(id),
  status TEXT NOT NULL DEFAULT 'draft', -- draft | scheduled | publishing | published | partial | failed
  scheduled_at INTEGER, -- ms epoch UTC; null = draft or "publish now"
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS hub_posts_due ON hub_posts (status, scheduled_at);
CREATE TABLE IF NOT EXISTS hub_variants (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES hub_posts(id),
  account_id TEXT NOT NULL REFERENCES hub_accounts(id),
  caption TEXT NOT NULL DEFAULT '',
  media_keys TEXT NOT NULL DEFAULT '[]', -- JSON array of hub_media keys, in order
  options TEXT NOT NULL DEFAULT '{}', -- JSON, network-specific (e.g. {"kind":"reel"})
  status TEXT NOT NULL DEFAULT 'draft', -- draft | scheduled | queued | publishing | published | failed
  remote_ref TEXT, -- e.g. Instagram container id, saved before media_publish
  external_id TEXT, -- the network's id of the published post
  url TEXT,
  error TEXT, -- pt-BR, shown to the owner
  attempts INTEGER NOT NULL DEFAULT 0,
  publish_key TEXT UNIQUE,
  next_check_at INTEGER, -- when a pending variant is polled again
  published_at INTEGER,
  updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS hub_variants_post ON hub_variants (post_id);
CREATE INDEX IF NOT EXISTS hub_variants_status ON hub_variants (status, next_check_at);
CREATE TABLE IF NOT EXISTS hub_media (
  key TEXT PRIMARY KEY, -- R2 object key
  workspace_id TEXT NOT NULL,
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  duration_ms INTEGER,
  status TEXT NOT NULL DEFAULT 'pending', -- pending (upload URL handed out) | ready (object seen in R2)
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS hub_post_automations (
  variant_id TEXT NOT NULL REFERENCES hub_variants(id),
  trigger_id INTEGER NOT NULL,
  PRIMARY KEY (variant_id, trigger_id)
);
