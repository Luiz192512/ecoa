// Settings the owner changes from /admin/settings, stored in the D1 `settings` table. Each falls back to the
// wrangler var of the same meaning, so an empty table behaves exactly like before the page existed.

import { getSetting, setSetting } from "./db";
import type { Env } from "./setter";

export interface Config {
  autopilot: boolean; // AUTOPILOT
  reply_delay_min_s: number; // REPLY_DELAY_MIN_S
  reply_delay_max_s: number; // REPLY_DELAY_MAX_S
  skool_link: string; // SKOOL_LINK
  track_links: boolean; // {{SKOOL_LINK}} goes out as /l/<code> and clicks are logged
  pause_on_manual_reply: boolean; // read by the agent's auto-pause: a hand-sent DM pauses the AI on that thread
  auto_resume_hours: number; // ...and resumes it after this many hours (0 = stay paused)
}

export const KEYS = [
  "autopilot",
  "reply_delay_min_s",
  "reply_delay_max_s",
  "skool_link",
  "track_links",
  "pause_on_manual_reply",
  "auto_resume_hours",
] as const;
type Key = (typeof KEYS)[number];

const num = (v: string | undefined, fallback: number) => (v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : fallback);

export async function getConfig(env: Env, snap?: Settings): Promise<Config> {
  const { results } = snap
    ? { results: KEYS.flatMap((key) => (snap.peek(key) === undefined ? [] : [{ key, value: snap.peek(key)! }])) }
    : await env.DB.prepare(`SELECT key, value FROM settings WHERE key IN (${KEYS.map((_, i) => `?${i + 1}`).join(", ")})`)
        .bind(...KEYS)
        .all<{ key: Key; value: string }>();
  const s = Object.fromEntries(results.map((r) => [r.key, r.value])) as Partial<Record<Key, string>>;
  return {
    autopilot: (s.autopilot ?? env.AUTOPILOT) === "true",
    reply_delay_min_s: num(s.reply_delay_min_s, num(env.REPLY_DELAY_MIN_S, 60)),
    reply_delay_max_s: num(s.reply_delay_max_s, num(env.REPLY_DELAY_MAX_S, 240)),
    skool_link: s.skool_link || env.SKOOL_LINK,
    track_links: s.track_links === "true", // off until the owner turns it on
    pause_on_manual_reply: (s.pause_on_manual_reply ?? "true") === "true",
    auto_resume_hours: num(s.auto_resume_hours, 12),
  };
}

export async function saveConfig(db: D1Database, c: Config): Promise<void> {
  await db.batch(
    KEYS.map((k) =>
      db.prepare(`INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = excluded.value`).bind(k, String(c[k])),
    ),
  );
}

// The Env every entry point hands down (cron, webhooks, admin): the stored settings layered over the wrangler
// vars, so setter.ts and comments.ts keep reading env.AUTOPILOT / env.SKOOL_LINK and get the owner's values.
export async function withSettings(env: Env, snap?: Settings): Promise<Env> {
  const c = await getConfig(env, snap);
  return {
    ...env,
    AUTOPILOT: String(c.autopilot),
    REPLY_DELAY_MIN_S: String(c.reply_delay_min_s),
    REPLY_DELAY_MAX_S: String(c.reply_delay_max_s),
    SKOOL_LINK: c.skool_link,
  };
}

// What one cron run reads from `settings`, in a single query when it starts, and hands to every step as an argument
// (never kept anywhere between runs). A step asks it as it would ask the database (db.getSetting / db.setSetting take
// it as an optional last argument) and, left out, they read and write the database directly. A write goes to the
// database first and then into the snapshot, so a step later in the same run sees what an earlier one stored.
//
// Held (`get` answers from here): the keys below, which no cron step writes except through `set`. Read once at the start
// and not held (`peek` only): what src/index.ts's login reads and src/meta.ts writes straight to the database
// (meta_hold, meta_usage), the Page keys. Not here at all: keys with a changing name (alert_at:, cron_fail:, login_fail:,
// test_code:, broadcast:), which keep reading the database, and long texts only drafting needs (community_facts,
// learned_knowledge), so a quiet minute doesn't carry them.
const CRON_KEYS = [
  "ig_token", "ig_token_at", "ig_account_id",
  "sync_at", "sync_step", "sync_step_at",
  "comments_sync_at", "comments_watermark",
  "joins_sync_at", "joins_watermark", "roster_at", "roster_cursor", "community_at",
  "mkey_id", "hub_insights_at", "hub_insights_full_at", "hub_refresh_at", "webhook_at",
] as const;
const AT_LOGIN = ["ig_token_previous", "meta_hold", "meta_usage", "page_id", "page_token", "page_route", "page_checked_at"] as const;
const HELD: ReadonlySet<string> = new Set([...KEYS, ...CRON_KEYS]);
const LOADED: ReadonlySet<string> = new Set([...HELD, ...AT_LOGIN]);

// What src/index.ts reads at the start of a run (login, ensurePage): each must be in HELD or AT_LOGIN.
export const LOGIN_KEYS = ["ig_token", "ig_account_id", "ig_token_previous", "meta_hold", "meta_usage", "page_id", "page_token", "page_route"];
export const PAGE_KEYS = ["ig_token", "ig_account_id", "page_token", "page_checked_at"];

export class Settings {
  private constructor(
    private d1: D1Database,
    private rows: Map<string, string>,
    // The cron steps with a failure streak running (cron_fail:<step> other than 0), told apart in the same query. Only
    // the names: their counters are still written to the database by cronStep.
    readonly failing: Set<string>,
  ) {}

  // One SELECT: the keys above, and the cron_fail range (a seek on the key; ';' follows ':') for the failing steps.
  static async load(d1: D1Database): Promise<Settings> {
    const keys = [...LOADED];
    const { results } = await d1
      .prepare(
        `SELECT key, value FROM settings WHERE key IN (${keys.map((_, i) => `?${i + 1}`).join(", ")})
           OR (key >= 'cron_fail:' AND key < 'cron_fail;' AND value != '0')`,
      )
      .bind(...keys)
      .all<{ key: string; value: string }>();
    const failing = new Set<string>();
    const rows = new Map<string, string>();
    for (const r of results) {
      if (r.key.startsWith("cron_fail:")) failing.add(r.key.slice("cron_fail:".length));
      else rows.set(r.key, r.value);
    }
    return new Settings(d1, rows, failing);
  }

  // Whether the snapshot loaded this key at all: `peek` is undefined both for a key that is not set and one it never loaded.
  holds(key: string): boolean {
    return LOADED.has(key);
  }

  // What the snapshot has for a key, without asking the database (undefined = not set, or not loaded: see `holds`).
  peek(key: string): string | undefined {
    return this.rows.get(key);
  }

  get(key: string): Promise<string | null> {
    return HELD.has(key) ? Promise.resolve(this.rows.get(key) ?? null) : getSetting(this.d1, key);
  }

  async set(key: string, value: string): Promise<void> {
    await setSetting(this.d1, key, value);
    this.remember(key, value);
  }

  // For a write that went to the database some other way (a batch with other statements): keeps the snapshot level with it.
  remember(key: string, value: string): void {
    if (HELD.has(key)) this.rows.set(key, value);
  }
}

// `keys` as they are now, for a `.get(key)`: what the snapshot loaded comes from it, anything else (and every key when
// there is no snapshot) from one query.
export async function readKeys(d1: D1Database, keys: string[], snap?: Settings): Promise<{ get(key: string): string | undefined }> {
  const asked = snap ? keys.filter((k) => !snap.holds(k)) : keys;
  const rows = new Map<string, string>();
  if (asked.length) {
    const { results } = await d1
      .prepare(`SELECT key, value FROM settings WHERE key IN (${asked.map((_, i) => `?${i + 1}`).join(", ")})`)
      .bind(...asked)
      .all<{ key: string; value: string }>();
    for (const r of results) rows.set(r.key, r.value);
  }
  return { get: (key) => (snap?.holds(key) ? snap.peek(key) : rows.get(key)) };
}
