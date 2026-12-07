// Cron: renews social tokens that expire within 7 days, through each adapter's refresh(). One account failing never
// stops the rest; accounts whose token can't be renewed go to 'reconnect' and the owner gets one phone alert.
import { getSetting, setSetting } from "../db";
import { alert, logError } from "../health";
import { loadTokens, setStatus } from "./accounts";
import { importKey, seal } from "./crypto";
import { adapters } from "./net";
import type { HubEnv, Network, TokenSet } from "./types";

const HOUR = 3_600_000;
const AHEAD_MS = 7 * 24 * HOUR;
const PER_RUN = 20; // D1 subrequest budget per cron invocation

// Re-seals a refreshed token onto the same account (bound to its id, like saveAccount) and marks the account ok.
export async function storeTokens(db: D1Database, id: string, tokens: TokenSet, key: CryptoKey, now: number): Promise<void> {
  const sealed = await seal(JSON.stringify(tokens), key, id);
  await db
    .prepare("UPDATE hub_accounts SET token_sealed = ?, token_expires_at = ?, status = 'ok', updated_at = ? WHERE id = ?")
    .bind(sealed, tokens.expiresAt, now, id)
    .run();
}

export async function refreshTokens(env: HubEnv, now: number): Promise<{ refreshed: number; reconnect: number; failed: number }> {
  const out = { refreshed: 0, reconnect: 0, failed: 0 };
  if (!env.HUB_TOKEN_KEY) return out;
  const key = await importKey(env.HUB_TOKEN_KEY);
  const { results } = await env.DB.prepare(
    `SELECT id, network, token_expires_at FROM hub_accounts
     WHERE dm_engine = 0 AND status != 'reconnect' AND token_expires_at IS NOT NULL AND token_expires_at < ?
     ORDER BY token_expires_at LIMIT ${PER_RUN}`,
  )
    .bind(now + AHEAD_MS)
    .all<{ id: string; network: Network; token_expires_at: number }>();
  for (const r of results) {
    try {
      const adapter = adapters[r.network];
      const tokens = await loadTokens(env.DB, r.id, key);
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
export async function refreshTokensHourly(env: HubEnv, now: number): Promise<void> {
  if (now - Number((await getSetting(env.DB, "hub_refresh_at")) ?? 0) < HOUR) return;
  await setSetting(env.DB, "hub_refresh_at", String(now));
  await refreshTokens(env, now);
}
