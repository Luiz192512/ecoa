-- Hub: brands (workspaces) and the social accounts connected to each. Run once after schema.sql.
-- The DM account (FewChat's own Instagram account) is a row with dm_engine = 1 and no token here: its token stays in
-- settings.ig_token, which FewChat refreshes. Every other account keeps an AES-GCM sealed token (src/hub/crypto.ts).
CREATE TABLE IF NOT EXISTS hub_workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#6d5efc',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS hub_accounts (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES hub_workspaces(id),
  network TEXT NOT NULL,
  external_id TEXT NOT NULL,
  name TEXT NOT NULL,
  avatar_url TEXT,
  status TEXT NOT NULL DEFAULT 'ok',
  scopes TEXT NOT NULL DEFAULT '[]',
  token_sealed TEXT,
  token_expires_at INTEGER,
  dm_engine INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (network, external_id)
);
CREATE INDEX IF NOT EXISTS hub_accounts_workspace ON hub_accounts (workspace_id);
INSERT OR IGNORE INTO hub_workspaces (id, name, color, created_at) VALUES ('default', 'Principal', '#6d5efc', 0);
