// The analytics runner (task 4.1): asks each connected account's adapter for daily metrics and upserts them into
// hub_account_daily / hub_post_daily. Account metrics use InsightRow.metrics keys followers, reach, views,
// engagements, clicks; post rows (refId = variant id) use views, reach, likes, comments, shares, saves, clicks.
import { getSetting, setSetting } from "../db";
import { logError } from "../health";
import { getAccount, loadTokens, setStatus } from "./accounts";
import { importKey } from "./crypto";
import { adapters } from "./net";
import type { HubEnv, InsightRow, Network } from "./types";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const GATE_MS = 6 * HOUR;
const PER_RUN = 5;
const CHUNK = 50; // statements per db.batch

const ACCOUNT_COLS = ["followers", "reach", "views", "engagements", "clicks"];
const POST_COLS = ["views", "reach", "likes", "comments", "shares", "saves", "clicks"];

// One statement per row (under D1's 100 bound params); a metric the row lacks binds NULL and COALESCE keeps the stored value.
function upsert(db: D1Database, table: string, key: string, cols: string[]) {
  const sql = `INSERT INTO ${table} (${key}, day, ${cols.join(", ")}, updated_at) VALUES (?, ?, ${cols.map(() => "?").join(", ")}, ?)
    ON CONFLICT(${key}, day) DO UPDATE SET ${cols.map((c) => `${c} = COALESCE(excluded.${c}, ${c})`).join(", ")}, updated_at = excluded.updated_at`;
  return (r: InsightRow, now: number) => db.prepare(sql).bind(r.refId, r.day, ...cols.map((c) => (typeof r.metrics[c] === "number" ? Math.round(r.metrics[c]) : null)), now);
}

export async function saveInsights(db: D1Database, rows: InsightRow[], now: number): Promise<void> {
  const acc = upsert(db, "hub_account_daily", "account_id", ACCOUNT_COLS);
  const post = upsert(db, "hub_post_daily", "variant_id", POST_COLS);
  const stmts = rows.map((r) => (r.kind === "account" ? acc(r, now) : post(r, now)));
  for (let i = 0; i < stmts.length; i += CHUNK) await db.batch(stmts.slice(i, i + CHUNK));
}

// Cron, every minute: does real work at most every 6 hours (settings gate), a few accounts per run, skipping accounts
// in 'reconnect'. First run per account looks back 28 days, later runs 3 days (networks revise recent numbers).
export async function runInsights(env: HubEnv, now: number): Promise<void> {
  if (now - Number((await getSetting(env.DB, "hub_insights_at")) ?? 0) < GATE_MS) return;
  await setSetting(env.DB, "hub_insights_at", String(now));

  const { results } = await env.DB.prepare(
    `SELECT a.id, a.network, d.u FROM hub_accounts a
     LEFT JOIN (SELECT account_id, MAX(updated_at) AS u FROM hub_account_daily GROUP BY account_id) d ON d.account_id = a.id
     WHERE a.status = 'ok' AND (a.token_sealed IS NOT NULL OR a.dm_engine = 1)`,
  ).all<{ id: string; network: Network; u: number | null }>();
  // Accounts that never get rows (a LinkedIn profile, a network not done yet) would stay "never fetched" and hold the
  // first slots forever: the last attempt counts too, kept in a setting.
  const tried = JSON.parse((await getSetting(env.DB, "hub_insights_tried")) ?? "{}") as Record<string, number>;
  const last = (r: { id: string; u: number | null }) => Math.max(r.u ?? 0, tried[r.id] ?? 0);
  const pick = results.sort((a, b) => last(a) - last(b)).slice(0, PER_RUN);
  const next: Record<string, number> = {};
  for (const r of results) if (tried[r.id]) next[r.id] = tried[r.id];
  for (const r of pick) next[r.id] = now;
  await setSetting(env.DB, "hub_insights_tried", JSON.stringify(next));

  const key = env.HUB_TOKEN_KEY ? await importKey(env.HUB_TOKEN_KEY) : null;
  const stubbed = new Set<Network>();
  for (const r of pick) {
    const adapter = adapters[r.network];
    if (!adapter || stubbed.has(r.network)) continue;
    try {
      const [tokens, account] = [await loadTokens(env.DB, r.id, key), await getAccount(env.DB, r.id)];
      if (!tokens || !account) continue;
      const since = now - (r.u === null ? 28 : 3) * DAY;
      await saveInsights(env.DB, await adapter.insights(env, account, tokens, since), now);
    } catch (e) {
      const msg = String((e as Error)?.message ?? e);
      if (msg.startsWith("auth:")) {
        await setStatus(env.DB, r.id, "reconnect", now);
        await logError(env.DB, "hub-insights", r.network, new Error("access refused: account set to reconnect"), now);
      } else if (/not implemented/.test(msg)) {
        stubbed.add(r.network); // another network's insights are still to come: one line per run, not an error per account
        console.warn(`hub-insights: ${r.network} insights not implemented yet, skipped`);
      } else {
        await logError(env.DB, "hub-insights", r.network, e, now);
      }
    }
  }
}
