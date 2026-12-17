// The analytics runner (task 4.1): asks each connected account's adapter for daily metrics and upserts them into
// hub_account_daily / hub_post_daily. Account metrics use InsightRow.metrics keys followers, reach, views,
// engagements, clicks; post rows (refId = variant id) use views, reach, likes, comments, shares, saves, clicks.
import { AsyncLocalStorage } from "node:async_hooks";
import { getSetting, setSetting } from "../db";
import { logError } from "../health";
import { metaBusy } from "../meta";
import { getAccount, loadTokens, setStatus } from "./accounts";
import { importKey } from "./crypto";
import { adapters } from "./net";
import type { HubEnv, InsightRow, Network } from "./types";
import type { Settings } from "../settings";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const GATE_MS = HOUR; // light run: today and yesterday, plus recent posts
const FULL_MS = 6 * HOUR; // full run: the last 3 days, which networks keep revising
const PER_RUN = 5;
const FIRST_PER_RUN = 2;
const FETCH_SOFT = 250; // no new account once this run made this many calls
const FETCH_HARD = 300; // calls past this are refused
const CHUNK = 50; // statements per db.batch

const scope = new AsyncLocalStorage<{ n: number }>();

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

// Cron, every minute: does real work at most every hour (settings gate), a few accounts per run, one at a time,
// skipping accounts in 'reconnect'. An account whose stored days don't reach 28 days back looks back 28 days; otherwise
// every 6 hours a run looks back 3 days (networks revise recent numbers) and the hourly runs in between 2 days. Outbound calls are capped per run (FETCH_SOFT / FETCH_HARD).
export async function runInsights(env: HubEnv, now: number, snap?: Settings): Promise<void> {
  if (now - Number((await getSetting(env.DB, "hub_insights_at", snap)) ?? 0) < GATE_MS) return;
  await setSetting(env.DB, "hub_insights_at", String(now), snap);
  const fullRun = now - Number((await getSetting(env.DB, "hub_insights_full_at", snap)) ?? 0) >= FULL_MS;
  if (fullRun) await setSetting(env.DB, "hub_insights_full_at", String(now), snap);

  const { results } = await env.DB.prepare(
    `SELECT a.id, a.network, a.dm_engine, d.u, d.oldest FROM hub_accounts a
     LEFT JOIN (SELECT account_id, MAX(updated_at) AS u, MIN(day) AS oldest FROM hub_account_daily GROUP BY account_id) d ON d.account_id = a.id
     WHERE a.status = 'ok' AND (a.token_sealed IS NOT NULL OR a.dm_engine = 1)`,
  ).all<{ id: string; network: Network; dm_engine: number; u: number | null; oldest: string | null }>();
  // Accounts that never get rows (a LinkedIn profile, a network not done yet) would stay "never fetched" and hold the
  // first slots forever: the last attempt counts too, kept in a setting.
  const tried = JSON.parse((await getSetting(env.DB, "hub_insights_tried")) ?? "{}") as Record<string, number>;
  const last = (r: { id: string; u: number | null }) => Math.max(r.u ?? 0, tried[r.id] ?? 0);
  let pick = results.sort((a, b) => last(a) - last(b)).slice(0, PER_RUN);
  // A first fetch reads weeks of days per account: two of those per run at most.
  if (pick.some((r) => last(r) === 0)) pick = pick.slice(0, FIRST_PER_RUN);
  const next: Record<string, number> = {};
  for (const r of results) if (tried[r.id]) next[r.id] = tried[r.id];
  const full = new Date(now - 28 * DAY).toISOString().slice(0, 10);

  // Counts this run's fetches (and only this run's: other cron steps run alongside in the same isolate), and past
  // FETCH_HARD refuses them, which adapters take as one lost read.
  const count = { n: 0 };
  const orig = globalThis.fetch;
  globalThis.fetch = ((...a: Parameters<typeof fetch>) => {
    const c = scope.getStore();
    if (c && ++c.n > FETCH_HARD) return Promise.reject(new Error("budget"));
    return orig(...a);
  }) as typeof fetch;
  try {
    await scope.run(count, async () => {
      const key = env.HUB_TOKEN_KEY ? await importKey(env.HUB_TOKEN_KEY) : null;
      const stubbed = new Set<Network>();
      for (const r of pick) {
        if (count.n >= FETCH_SOFT) break;
        const adapter = adapters[r.network];
        if (!adapter || stubbed.has(r.network)) continue;
        // FewChat's own DM account shares Meta's budgets with the DMs: reads wait while they are held or nearly used.
        if (r.dm_engine === 1 && metaBusy(now, "read")) continue;
        next[r.id] = now;
        try {
          const [tokens, account] = [await loadTokens(env.DB, r.id, key), await getAccount(env.DB, r.id)];
          if (!tokens || !account) continue;
          const since = now - (!r.oldest || r.oldest > full ? 28 : fullRun ? 3 : 2) * DAY;
          await saveInsights(env.DB, await adapter.insights(env, account, tokens, since), now);
        } catch (e) {
          const msg = String((e as Error)?.message ?? e);
          if (msg.startsWith("auth:")) {
            await setStatus(env.DB, r.id, "reconnect", now);
            await logError(env.DB, "hub-insights", r.network, new Error("access refused: account set to reconnect"), now);
          } else if (/not implemented/.test(msg)) {
            stubbed.add(r.network); // another network's insights are still to come: one line per run, not an error per account
            console.warn(`hub-insights: ${r.network} insights not implemented yet, skipped`);
          } else if (msg !== "budget") {
            await logError(env.DB, "hub-insights", r.network, e, now);
          }
        }
      }
    });
  } finally {
    globalThis.fetch = orig;
    await setSetting(env.DB, "hub_insights_tried", JSON.stringify(next));
  }
}
