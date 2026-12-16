// Usernames, names and profile pictures for the inbox. Instagram's CDN picture URLs expire, so they're linked (never
// stored as images) and looked up again every few days, a batch per cron tick: mostly people never looked up (newest thread first), with a quarter reserved for the oldest lookups.

import * as db from "./db";
import { fetchProfile, metaBusy, unifiedToken } from "./meta";
import type { Env } from "./setter";
import type { Settings } from "./settings";

const STALE_MS = 3 * 24 * 60 * 60 * 1000;
// Unified login's calls come out of the Meta app's own budget (RATE_LIMITED in src/meta.ts), where 40 lookups a minute
// was the biggest single spend: a quarter of that still catches up a few hundred threads an hour.
const PER_TICK = 40;
const PER_TICK_UNIFIED = 10;

export async function saveProfile(d1: D1Database, leadId: string, p: { username: string | null; name: string | null; pic: string | null }, now: number): Promise<void> {
  await d1
    .prepare(
      `UPDATE leads SET username = COALESCE(?2, username), first_name = COALESCE(first_name, ?3), profile_pic = COALESCE(?4, profile_pic), profile_at = ?5
       WHERE subscriber_id = ?1`,
    )
    .bind(leadId, p.username, p.name, p.pic, now)
    .run();
}

export async function refreshProfiles(env: Env, now: number, snap?: Settings): Promise<void> {
  const token = await db.getSetting(env.DB, "ig_token", snap);
  if (!token) return;
  const limit = unifiedToken(token) ? PER_TICK_UNIFIED : PER_TICK;
  // Two seeks (migrations/perf_1_indexes.sql) instead of one walk over every lead. A quarter of the batch is kept for
  // the oldest lookups past STALE_MS, so a flood of never-looked-up leads (a viral post, a history import) can't leave the
  // people actually talking with an expired picture; the rest goes to never-looked-up leads, newest thread first, and
  // whatever either side leaves unused goes to the other.
  const reserve = Math.floor(limit / 4);
  const { results: stale } = await env.DB.prepare(`SELECT subscriber_id FROM leads WHERE profile_at < ?1 AND members IS NULL ORDER BY profile_at LIMIT ?2`)
    .bind(now - STALE_MS, limit)
    .all<{ subscriber_id: string }>();
  const { results: fresh } = await env.DB.prepare(
    `SELECT subscriber_id FROM leads WHERE profile_at IS NULL AND members IS NULL ORDER BY COALESCE(last_at, created_at) DESC LIMIT ?1`,
  )
    .bind(limit - Math.min(stale.length, reserve))
    .all<{ subscriber_id: string }>();
  const staleTake = stale.slice(0, Math.min(stale.length, Math.max(reserve, limit - fresh.length)));
  for (const { subscriber_id } of [...fresh, ...staleTake]) {
    if (metaBusy(Date.now(), "lookup")) break; // what's left of that budget is for people writing in right now
    await saveProfile(env.DB, subscriber_id, await fetchProfile(token, subscriber_id), now);
  }
}
