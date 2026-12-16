import * as db from "../src/db";
import worker from "../src/index";
import type { Env } from "../src/setter";

export const MIN = 60_000;

// Every statement a run prepares, so a test can count what it asks the database. `hide` makes the ones it matches fail.
export function watch(d1: D1Database, hide: (sql: string) => boolean = () => false) {
  const seen: string[] = [];
  const spy = {
    prepare: (sql: string) => {
      if (hide(sql)) throw new Error("D1_ERROR: hidden by the test");
      seen.push(sql);
      return d1.prepare(sql);
    },
    batch: (s: D1PreparedStatement[]) => d1.batch(s),
  } as unknown as D1Database;
  return { spy, seen };
}

// A connected install in the middle of an idle minute: every time gate was passed a moment ago, nobody is waiting.
export async function idleInstall(d1: D1Database, now: number) {
  const put = (k: string, v: string) => db.setSetting(d1, k, v);
  await put("ig_token", "IGAAtest");
  await put("ig_account_id", "acct-1");
  await put("ig_token_at", String(now));
  for (const k of ["comments_sync_at", "comments_watermark", "sync_at", "hub_insights_at", "hub_refresh_at", "webhook_at"]) await put(k, String(now));
}

export async function runCron(d1: D1Database, extra: Partial<Env> = {}) {
  const jobs: Promise<unknown>[] = [];
  const env = { DB: d1, AUTOPILOT: "false", TRANSPORT: "meta", SKOOL_LINK: "https://x", ...extra } as unknown as Env;
  await worker.scheduled({} as ScheduledController, env, { waitUntil: (p: Promise<unknown>) => void jobs.push(p), passThroughOnException: () => {} } as unknown as ExecutionContext);
  await Promise.all(jobs);
}
