-- Hub: daily analytics snapshots per account and per published post variant, written by src/hub/insights.ts.
-- day is the owner's local day (YYYY-MM-DD, America/Sao_Paulo). A metric a network does not give stays NULL.
CREATE TABLE IF NOT EXISTS hub_account_daily (
  account_id TEXT NOT NULL,
  day TEXT NOT NULL,
  followers INTEGER,
  reach INTEGER,
  views INTEGER,
  engagements INTEGER,
  clicks INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, day)
);
CREATE TABLE IF NOT EXISTS hub_post_daily (
  variant_id TEXT NOT NULL,
  day TEXT NOT NULL,
  views INTEGER,
  reach INTEGER,
  likes INTEGER,
  comments INTEGER,
  shares INTEGER,
  saves INTEGER,
  clicks INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (variant_id, day)
);
