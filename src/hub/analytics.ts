// Aggregation for Início and Analytics (task 4.2). Pure reads over hub_account_daily, hub_post_daily, hub_variants.
// Days are YYYY-MM-DD in America/Sao_Paulo; ranges are [from, to] inclusive.

import { localParts, zonedUtc } from "./ui/compose";

export interface Kpis {
  followers: number | null; // latest known in range
  reach: number | null;
  views: number | null;
  engagements: number | null;
  clicks: number | null;
  posts: number; // variants published in range
  engagementRate: number | null; // engagements / reach, 0..1
}

export interface KpisWithDelta {
  now: Kpis;
  before: Kpis; // the same number of days just before `from`
}

export interface DayPoint {
  day: string;
  reach: number | null;
  views: number | null;
  followers: number | null;
}

export interface TopPost {
  variantId: string;
  postId: string;
  accountId: string;
  network: string;
  caption: string;
  url: string | null;
  publishedAt: number;
  views: number;
  reach: number;
  engagements: number; // likes + comments + shares + saves
}

// D1 allows 100 bound params: run `sql` (with `IN (?)` as the ids slot) per chunk of 90 ids and merge the rows.
async function inChunks<T>(db: D1Database, sql: string, ids: string[], ...rest: unknown[]): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 90) {
    const chunk = ids.slice(i, i + 90);
    const q = sql.replace("IN (?)", `IN (${chunk.map(() => "?").join(",")})`);
    out.push(...(await db.prepare(q).bind(...chunk, ...rest).all<T>()).results);
  }
  return out;
}

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
function daysOf(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}
// Sum of the non-null values, null when there are none.
function sum(vals: (number | null)[]): number | null {
  const got = vals.filter((v): v is number => v != null);
  return got.length ? got.reduce((a, b) => a + b, 0) : null;
}

interface AccountDay {
  account_id: string;
  day: string;
  followers: number | null;
  reach: number | null;
  views: number | null;
  engagements: number | null;
  clicks: number | null;
}
const accountDays = (db: D1Database, ids: string[], from: string, to: string) =>
  inChunks<AccountDay>(db, "SELECT account_id, day, followers, reach, views, engagements, clicks FROM hub_account_daily WHERE account_id IN (?) AND day >= ? AND day <= ?", ids, from, to);

interface PostRow {
  id: string;
  post_id: string;
  account_id: string;
  network: string | null;
  caption: string;
  url: string | null;
  published_at: number;
  snap: string | null; // the latest snapshot's day, null when the post has none yet
  views: number | null;
  reach: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
}
// Published variants whose published_at falls on the local days [from, to], each with its latest snapshot.
const publishedPosts = (db: D1Database, ids: string[], from: string, to: string) =>
  inChunks<PostRow>(
    db,
    `SELECT v.id, v.post_id, v.account_id, a.network, v.caption, v.url, v.published_at,
       d.day AS snap, d.views, d.reach, d.likes, d.comments, d.shares, d.saves
     FROM hub_variants v
     LEFT JOIN hub_accounts a ON a.id = v.account_id
     LEFT JOIN hub_post_daily d ON d.variant_id = v.id AND d.day = (SELECT MAX(day) FROM hub_post_daily WHERE variant_id = v.id)
     WHERE v.account_id IN (?) AND v.status = 'published' AND v.published_at >= ? AND v.published_at < ?`,
    ids,
    zonedUtc(from, "00:00"),
    zonedUtc(addDays(to, 1), "00:00"),
  );
const engagementsOf = (p: PostRow) => (p.likes ?? 0) + (p.comments ?? 0) + (p.shares ?? 0) + (p.saves ?? 0);

function kpisOf(rows: AccountDay[], posts: number): Kpis {
  const latest = new Map<string, AccountDay>();
  for (const r of rows) if (r.followers != null && (latest.get(r.account_id)?.day ?? "") < r.day) latest.set(r.account_id, r);
  const reach = sum(rows.map((r) => r.reach));
  const engagements = sum(rows.map((r) => r.engagements));
  return {
    followers: sum([...latest.values()].map((r) => r.followers)),
    reach,
    views: sum(rows.map((r) => r.views)),
    engagements,
    clicks: sum(rows.map((r) => r.clicks)),
    posts,
    engagementRate: reach ? (engagements ?? 0) / reach : null,
  };
}

export async function kpis(db: D1Database, accountIds: string[], from: string, to: string): Promise<KpisWithDelta> {
  const n = daysOf(from, to).length;
  const bFrom = addDays(from, -n);
  const bTo = addDays(from, -1);
  // One read covering both periods, split by day.
  const rows = await accountDays(db, accountIds, bFrom, to);
  const posts = await publishedPosts(db, accountIds, bFrom, to);
  const nowStart = zonedUtc(from, "00:00");
  return {
    now: kpisOf(rows.filter((r) => r.day >= from), posts.filter((p) => p.published_at >= nowStart).length),
    before: kpisOf(rows.filter((r) => r.day <= bTo), posts.filter((p) => p.published_at < nowStart).length),
  };
}

// One point per day in range (nulls where nothing was recorded), summed across accounts.
export async function series(db: D1Database, accountIds: string[], from: string, to: string): Promise<DayPoint[]> {
  const byDay = new Map<string, AccountDay[]>();
  for (const r of await accountDays(db, accountIds, from, to)) byDay.set(r.day, [...(byDay.get(r.day) ?? []), r]);
  return daysOf(from, to).map((day) => {
    const rs = byDay.get(day) ?? [];
    return { day, reach: sum(rs.map((r) => r.reach)), views: sum(rs.map((r) => r.views)), followers: sum(rs.map((r) => r.followers)) };
  });
}

// A published post with no snapshot yet is listed with zeros.
export async function topPosts(db: D1Database, accountIds: string[], from: string, to: string, limit: number): Promise<TopPost[]> {
  return (await publishedPosts(db, accountIds, from, to))
    .map((p) => ({
      variantId: p.id,
      postId: p.post_id,
      accountId: p.account_id,
      network: p.network ?? "",
      caption: p.caption,
      url: p.url,
      publishedAt: p.published_at,
      views: p.views ?? 0,
      reach: p.reach ?? 0,
      engagements: engagementsOf(p),
    }))
    .sort((a, b) => b.engagements - a.engagements || b.views - a.views)
    .slice(0, Math.max(0, limit));
}

// Best time to post from the owner's own history: [weekday 0=Monday..6][hour 0..23] = average engagements per post
// published in that slot (local time), null where there is no post. needs >= 1 post to be meaningful.
// Posts with no snapshot yet are left out, so a post published minutes ago doesn't drag its slot down.
export async function bestTimes(db: D1Database, accountIds: string[], from: string, to: string): Promise<(number | null)[][]> {
  const total = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  const count = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  for (const p of await publishedPosts(db, accountIds, from, to)) {
    if (p.snap == null) continue;
    const { date, time } = localParts(p.published_at);
    const wd = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
    const h = Number(time.slice(0, 2));
    total[wd][h] += engagementsOf(p);
    count[wd][h]++;
  }
  return total.map((row, wd) => row.map((t, h) => (count[wd][h] ? t / count[wd][h] : null)));
}

// RFC 4180 with Brazilian Excel's ";": quote a field holding a separator, quote or line break, doubling its quotes. A
// cell starting with = + - @ tab or CR gets a leading ' so a spreadsheet never runs it as a formula.
const csvField = (v: unknown) => {
  const raw = v == null ? "" : String(v);
  const s = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

// CSV (";" separated, header row, UTF-8 with BOM for Excel) of the daily account rows in range.
export async function exportCsv(db: D1Database, accountIds: string[], from: string, to: string): Promise<string> {
  const rows = await inChunks<AccountDay & { name: string; network: string }>(
    db,
    `SELECT d.account_id, d.day, d.followers, d.reach, d.views, d.engagements, d.clicks, a.name, a.network
     FROM hub_account_daily d JOIN hub_accounts a ON a.id = d.account_id
     WHERE d.account_id IN (?) AND d.day >= ? AND d.day <= ?`,
    accountIds,
    from,
    to,
  );
  rows.sort((a, b) => a.day.localeCompare(b.day) || a.name.localeCompare(b.name) || a.account_id.localeCompare(b.account_id));
  const lines = [
    "data;conta;rede;seguidores;alcance;visualizacoes;engajamento;cliques",
    ...rows.map((r) => [r.day, r.name, r.network, r.followers, r.reach, r.views, r.engagements, r.clicks].map(csvField).join(";")),
  ];
  return "﻿" + lines.map((l) => l + "\r\n").join("");
}
