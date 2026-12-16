-- Indexes for the per-minute work that grows with the account (docs/produto/relatorios/02-desempenho-backend-d1.md).
-- Indexes only: safe to run before the code ships, and the code before them keeps working.

-- refreshProfiles (src/profiles.ts) ran every minute over leads_by_recent, reading every lead to find none pending.
-- Two seeks now: leads never looked up (partial, so it holds only those and empties as the lookups catch up), and the
-- oldest lookups past their three days.
CREATE INDEX IF NOT EXISTS leads_unprofiled ON leads (COALESCE(last_at, created_at)) WHERE profile_at IS NULL AND members IS NULL;
CREATE INDEX IF NOT EXISTS leads_by_profile ON leads (profile_at);
