// Repository for hub_workspaces and hub_accounts (migrations/hub_1_accounts.sql).
import { getSetting } from "../db";
import { open, seal } from "./crypto";
import type { AccountDraft, AccountStatus, Network, SocialAccount, TokenSet, Workspace } from "./types";

interface AccountRow {
  id: string;
  workspace_id: string;
  network: Network;
  external_id: string;
  name: string;
  avatar_url: string | null;
  status: AccountStatus;
  scopes: string;
  token_sealed: string | null;
  token_expires_at: number | null;
  dm_engine: number;
}

const toAccount = (r: AccountRow): SocialAccount => ({
  id: r.id,
  workspaceId: r.workspace_id,
  network: r.network,
  externalId: r.external_id,
  name: r.name,
  avatarUrl: r.avatar_url,
  status: r.status,
  scopes: JSON.parse(r.scopes || "[]"),
  tokenExpiresAt: r.token_expires_at,
  dmEngine: r.dm_engine === 1,
});

export async function listWorkspaces(db: D1Database): Promise<Workspace[]> {
  const { results } = await db.prepare("SELECT id, name, color, created_at FROM hub_workspaces ORDER BY created_at, name").all<{ id: string; name: string; color: string; created_at: number }>();
  return results.map((r) => ({ id: r.id, name: r.name, color: r.color, createdAt: r.created_at }));
}

export async function saveWorkspace(db: D1Database, w: { id?: string; name: string; color: string }, now: number): Promise<string> {
  // The color lands in a style attribute: only #rrggbb may ever be stored.
  if (!/^#[0-9a-f]{6}$/i.test(w.color)) throw new Error("saveWorkspace: color must be #rrggbb");
  const id = w.id ?? crypto.randomUUID();
  await db
    .prepare("INSERT INTO hub_workspaces (id, name, color, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, color = excluded.color")
    .bind(id, w.name, w.color, now)
    .run();
  return id;
}

export async function listAccounts(db: D1Database, workspaceId?: string): Promise<SocialAccount[]> {
  const q = workspaceId
    ? db.prepare("SELECT * FROM hub_accounts WHERE workspace_id = ? ORDER BY network, name").bind(workspaceId)
    : db.prepare("SELECT * FROM hub_accounts ORDER BY workspace_id, network, name");
  return (await q.all<AccountRow>()).results.map(toAccount);
}

export async function getAccount(db: D1Database, id: string): Promise<SocialAccount | null> {
  const r = await db.prepare("SELECT * FROM hub_accounts WHERE id = ?").bind(id).first<AccountRow>();
  return r ? toAccount(r) : null;
}

// Insert or update by (network, external_id); keeps the existing id and workspace on reconnect. Returns the id.
export async function saveAccount(db: D1Database, workspaceId: string, a: AccountDraft, tokens: TokenSet, key: CryptoKey, now: number): Promise<string> {
  // The id must be known before sealing: the token is bound to it. A reconnect keeps the existing row's id.
  const existing = await db.prepare("SELECT id FROM hub_accounts WHERE network = ? AND external_id = ?").bind(a.network, a.externalId).first<{ id: string }>();
  const id = existing?.id ?? crypto.randomUUID();
  const sealed = await seal(JSON.stringify(tokens), key, id);
  const row = await db
    .prepare(
      `INSERT INTO hub_accounts (id, workspace_id, network, external_id, name, avatar_url, status, scopes, token_sealed, token_expires_at, dm_engine, created_at, updated_at, meta_user_id)
       VALUES (?, ?, ?, ?, ?, ?, 'ok', ?, ?, ?, 0, ?, ?, ?)
       ON CONFLICT(network, external_id) DO UPDATE SET name = excluded.name, avatar_url = excluded.avatar_url, status = 'ok',
         scopes = excluded.scopes, token_sealed = excluded.token_sealed, token_expires_at = excluded.token_expires_at, updated_at = excluded.updated_at, meta_user_id = excluded.meta_user_id
       RETURNING id`,
    )
    .bind(id, workspaceId, a.network, a.externalId, a.name, a.avatarUrl, JSON.stringify(a.scopes), sealed, tokens.expiresAt, now, now, a.metaUserId ?? null)
    .first<{ id: string }>();
  return row!.id;
}

// The person removed the app (or asked for deletion): their sealed tokens go; the accounts stay, asking to reconnect.
export async function forgetTokensOf(db: D1Database, metaUserId: string, now: number): Promise<void> {
  await db
    .prepare("UPDATE hub_accounts SET token_sealed = NULL, token_expires_at = NULL, status = 'reconnect', updated_at = ?1 WHERE token_sealed IS NOT NULL AND instr(',' || meta_user_id || ',', ',' || ?2 || ',') > 0")
    .bind(now, metaUserId)
    .run();
}

export async function setStatus(db: D1Database, id: string, status: AccountStatus, now: number): Promise<void> {
  await db.prepare("UPDATE hub_accounts SET status = ?, updated_at = ? WHERE id = ?").bind(status, now, id).run();
}

export async function moveAccount(db: D1Database, id: string, workspaceId: string, now: number): Promise<void> {
  await db.prepare("UPDATE hub_accounts SET workspace_id = ?, updated_at = ? WHERE id = ?").bind(workspaceId, now, id).run();
}

// The tokens the Hub publishes with. The DM account uses its own sealed token when the owner connected it through the
// Hub's publishing login (FewChat's DM login usually lacks the publish permission); otherwise FewChat's (settings).
// FewChat itself never reads this: its DMs keep settings.ig_token.
export async function loadTokens(db: D1Database, id: string, key: CryptoKey | null): Promise<TokenSet | null> {
  const r = await db.prepare("SELECT dm_engine, token_sealed, token_expires_at FROM hub_accounts WHERE id = ?").bind(id).first<{ dm_engine: number; token_sealed: string | null; token_expires_at: number | null }>();
  if (!r) return null;
  if (r.dm_engine === 1 && r.token_sealed && key) return JSON.parse(await open(r.token_sealed, key, id)) as TokenSet;
  if (r.dm_engine === 1) {
    const access = await getSetting(db, "ig_token");
    if (!access) return null;
    const [pageId, pageToken] = [await getSetting(db, "page_id"), await getSetting(db, "page_token")];
    return { access, expiresAt: null, extra: pageId && pageToken ? { pageId, pageToken } : undefined };
  }
  if (!r.token_sealed || !key) return null;
  return JSON.parse(await open(r.token_sealed, key, id)) as TokenSet;
}

// Makes sure FewChat's connected Instagram account is listed as the DM account, in the default workspace.
// Idempotent: one read when nothing changed, writes only when the connected account or its handle did. If the owner
// reconnects with another Instagram account, the old row stops being the DM account, so it can never be handed the new
// account's token by loadTokens.
export async function ensureDmAccount(db: D1Database, handle: string, now: number): Promise<void> {
  const id = await getSetting(db, "ig_account_id");
  if (!id) return;
  const name = handle ? `@${handle}` : "Instagram";
  const { results } = await db.prepare("SELECT external_id, name FROM hub_accounts WHERE dm_engine = 1").all<{ external_id: string; name: string }>();
  if (results.length === 1 && results[0].external_id === id && results[0].name === name) return;
  await db.batch([
    db.prepare("UPDATE hub_accounts SET dm_engine = 0, updated_at = ? WHERE dm_engine = 1 AND NOT (network = 'instagram' AND external_id = ?)").bind(now, id),
    db
      .prepare(
        `INSERT INTO hub_accounts (id, workspace_id, network, external_id, name, status, dm_engine, created_at, updated_at)
         VALUES (?, 'default', 'instagram', ?, ?, 'ok', 1, ?, ?)
         ON CONFLICT(network, external_id) DO UPDATE SET dm_engine = 1, name = excluded.name, updated_at = excluded.updated_at`,
      )
      .bind(crypto.randomUUID(), id, name, now, now),
  ]);
}
