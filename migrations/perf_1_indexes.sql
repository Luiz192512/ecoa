-- Indexes for the per-minute work that grows with the account (docs/produto/relatorios/02-desempenho-backend-d1.md).
-- Indexes only: safe to run before the code ships, and the code before them keeps working.

-- refreshProfiles (src/profiles.ts) ran every minute over leads_by_recent, reading every lead to find none pending.
-- Two seeks now: leads never looked up (partial, so it holds only those and empties as the lookups catch up), and the
-- oldest lookups past their three days.
CREATE INDEX IF NOT EXISTS leads_unprofiled ON leads (COALESCE(last_at, created_at)) WHERE profile_at IS NULL AND members IS NULL;
-- Partial on NOT NULL on purpose: a plain (profile_at) index got picked for "profile_at IS NULL" too (checked on
-- wrangler's local D1 engine), reading and sorting every unlooked-up lead instead of leaving that to leads_unprofiled.
CREATE INDEX IF NOT EXISTS leads_by_profile ON leads (profile_at) WHERE profile_at IS NOT NULL;

-- Home's "new contacts", DM reach and runs by trigger filter on created_at ranges and read every row of these three
-- (about 3M rows a visit on a 200k-lead account). Plain indexes: their queries have no status or lead to lead them.
CREATE INDEX IF NOT EXISTS leads_by_created ON leads (created_at);
CREATE INDEX IF NOT EXISTS flow_sends_by_created ON flow_sends (created_at);
CREATE INDEX IF NOT EXISTS flow_starts_by_created ON flow_starts (created_at);

-- A thread's click count (the Inbox, one per open thread) scanned every click.
CREATE INDEX IF NOT EXISTS clicks_by_lead ON clicks (subscriber_id);

-- The AI page's flagged count scanned every lead.
CREATE INDEX IF NOT EXISTS leads_flagged ON leads (subscriber_id) WHERE status = 'flagged';

-- The health checks (every minute) and Home's problems list count the failed comment DMs and AI replies of the last
-- 15 minutes to a day. (status, created_at) as the report asked, but partial: nearly every row is 'sent' or 'ignored',
-- and a plain index led by status gets picked by queries on those (see flow_sends_failed in read_indexes.sql). Only a
-- query that says status = 'failed' can use these, and with status leading they beat comments_queue and drafts_by_status.
CREATE INDEX IF NOT EXISTS comments_failed ON comments (status, created_at) WHERE status = 'failed';
CREATE INDEX IF NOT EXISTS drafts_failed ON drafts (status, created_at) WHERE status = 'failed';
