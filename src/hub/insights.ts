// The analytics runner (task 4.1): asks each connected account's adapter for daily metrics and upserts them into
// hub_account_daily / hub_post_daily. Account metrics use InsightRow.metrics keys followers, reach, views,
// engagements, clicks; post rows (refId = variant id) use views, reach, likes, comments, shares, saves, clicks.
import type { HubEnv } from "./types";

// Cron, every minute: does real work at most every 6 hours (settings gate), a few accounts per run, skipping accounts
// in 'reconnect'. First run per account looks back 28 days, later runs 3 days (networks revise recent numbers).
export async function runInsights(env: HubEnv, now: number): Promise<void> {
  throw new Error("insights: runInsights not implemented yet");
}
