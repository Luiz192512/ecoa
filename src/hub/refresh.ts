// Cron: renews social tokens that expire within 7 days, through each adapter's refresh(). One account failing never
// stops the rest; accounts whose token can't be renewed go to 'reconnect' and the owner gets one phone alert.
import { getSetting, setSetting } from "../db";
import { alert, DB_BLIP, logError } from "../health";
import { loadTokens, setStatus } from "./accounts";
import { importKey, seal } from "./crypto";
import { adapters } from "./net";
import type { HubEnv, Network, TokenSet } from "./types";
import type { Settings } from "../settings";

const HOUR = 3_600_000;
const AHEAD_MS = 7 * 24 * HOUR;
const PER_RUN = 20; // D1 subrequest budget per cron invocation

// Re-seals a refreshed token onto the same account (bound to its id, like saveAccount). A new token fixes 'reconnect',
// but 'limited' is the network's own verdict on the account, not on the token: it stays.
export async function storeTokens(db: D1Database, id: string, tokens: TokenSet, key: CryptoKey, now: number): Promise<void> {
  const sealed = await seal(JSON.stringify(tokens), key, id);
  await db
    .prepare(
      "UPDATE hub_accounts SET token_sealed = ?, token_expires_at = ?, status = CASE WHEN status IN ('ok', 'reconnect') THEN 'ok' ELSE status END, updated_at = ? WHERE id = ?",
    )
    .bind(sealed, tokens.expiresAt, now, id)
    .run();
}

export async function refreshTokens(env: HubEnv, now: number): Promise<{ refreshed: number; reconnect: number; failed: number }> {
  const out = { refreshed: 0, reconnect: 0, failed: 0 };
  if (!env.HUB_TOKEN_KEY) {
    // Without the key nothing can be renewed: say so (alert() keeps itself to one push an hour), unless there is nothing to renew.
    const sealed = await env.DB.prepare("SELECT 1 FROM hub_accounts WHERE dm_engine = 0 AND token_sealed IS NOT NULL LIMIT 1").first();
    if (sealed) {
      await logError(env.DB, "hub-refresh", null, new Error("HUB_TOKEN_KEY is not set: social tokens are not being renewed"), now);
      await alert(env, "hub-token-key", "falta a chave HUB_TOKEN_KEY, os tokens não serão renovados", "Cadastre o segredo HUB_TOKEN_KEY no Worker (veja o SETUP).", now);
    }
    return out;
  }
  const key = await importKey(env.HUB_TOKEN_KEY);
  // No attempt counter (that would need a migration): every attempt touches updated_at first and the oldest attempt goes
  // first, so a row that keeps throwing moves to the back of the line and can't hold one of the 20 slots run after run.
  // A token that can't be opened (wrong key, tampered value) will never work again: it goes to 'reconnect' right away.
  const { results } = await env.DB.prepare(
    `SELECT id, network, token_expires_at FROM hub_accounts
     WHERE dm_engine = 0 AND status != 'reconnect' AND token_expires_at IS NOT NULL AND token_expires_at < ?
     ORDER BY updated_at, token_expires_at LIMIT ${PER_RUN}`,
  )
    .bind(now + AHEAD_MS)
    .all<{ id: string; network: Network; token_expires_at: number }>();
  for (const r of results) {
    try {
      await env.DB.prepare("UPDATE hub_accounts SET updated_at = ? WHERE id = ?").bind(now, r.id).run();
      const adapter = adapters[r.network];
      let tokens: TokenSet | null;
      try {
        tokens = await loadTokens(env.DB, r.id, key);
      } catch (e) {
        if (DB_BLIP.test(String((e as Error)?.message))) throw e; // the database, not the token: try again next run
        // A fixed message: a JSON.parse error could quote the opened plaintext.
        await logError(env.DB, "hub-refresh", r.network, new Error("sealed token could not be opened (wrong HUB_TOKEN_KEY or tampered value)"), now);
        await setStatus(env.DB, r.id, "reconnect", now);
        out.reconnect++;
        continue;
      }
      if (!adapter || !tokens) continue;
      const next = await adapter.refresh(env, tokens);
      // An expired token handed back unchanged can't work either: the owner reconnects.
      if (next === null || (next === tokens && r.token_expires_at <= now)) {
        await setStatus(env.DB, r.id, "reconnect", now);
        out.reconnect++;
      } else if (next !== tokens) {
        await storeTokens(env.DB, r.id, next, key, now);
        out.refreshed++;
      }
    } catch (e) {
      out.failed++;
      await logError(env.DB, "hub-refresh", r.network, e, now);
    }
  }
  if (out.reconnect) {
    await alert(env, "hub-reconnect", `${out.reconnect} conta(s) precisam reconectar`, "O acesso não pôde ser renovado. Abra Contas no Ecoa e reconecte.", now);
  }
  return out;
}

// The cron runs every minute; tokens need a look at most once an hour.
export async function refreshTokensHourly(env: HubEnv, now: number, snap?: Settings): Promise<void> {
  if (now - Number((await getSetting(env.DB, "hub_refresh_at", snap)) ?? 0) < HOUR) return;
  await setSetting(env.DB, "hub_refresh_at", String(now), snap);
  await refreshTokens(env, now);
}
