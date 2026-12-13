-- Who connected each account (Meta's app-scoped user id, or ids comma separated): /deauthorize and /data-deletion
-- name that person, and their accounts' tokens are erased. Accounts connected before this have none until reconnected.
ALTER TABLE hub_accounts ADD COLUMN meta_user_id TEXT;
