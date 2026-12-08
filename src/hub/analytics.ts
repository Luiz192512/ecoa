// Aggregation for Início and Analytics (task 4.2). Pure reads over hub_account_daily, hub_post_daily, hub_variants.
// Days are YYYY-MM-DD in America/Sao_Paulo; ranges are [from, to] inclusive.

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

export async function kpis(db: D1Database, accountIds: string[], from: string, to: string): Promise<KpisWithDelta> {
  throw new Error("analytics: kpis not implemented yet");
}

// One point per day in range (nulls where nothing was recorded), summed across accounts.
export async function series(db: D1Database, accountIds: string[], from: string, to: string): Promise<DayPoint[]> {
  throw new Error("analytics: series not implemented yet");
}

export async function topPosts(db: D1Database, accountIds: string[], from: string, to: string, limit: number): Promise<TopPost[]> {
  throw new Error("analytics: topPosts not implemented yet");
}

// Best time to post from the owner's own history: [weekday 0=Monday..6][hour 0..23] = average engagements per post
// published in that slot (local time), null where there is no post. needs >= 1 post to be meaningful.
export async function bestTimes(db: D1Database, accountIds: string[], from: string, to: string): Promise<(number | null)[][]> {
  throw new Error("analytics: bestTimes not implemented yet");
}

// CSV (comma separated, header row, UTF-8 with BOM for Excel) of the daily account rows in range.
export async function exportCsv(db: D1Database, accountIds: string[], from: string, to: string): Promise<string> {
  throw new Error("analytics: exportCsv not implemented yet");
}
