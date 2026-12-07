// Task 1.6 fills this file: the in-process bridge between the Hub and FewChat's DM engine (same Worker, same D1).
import type { DmMetrics } from "./types";

// DM metrics for [from, to), the same numbers the console Home page shows (src/home.ts), for the Hub dashboards.
export async function dmMetrics(_db: D1Database, _from: number, _to: number): Promise<DmMetrics> {
  throw new Error("dmMetrics: not implemented");
}

// Binds a published Instagram post to a comment-to-DM automation: the trigger's media_id becomes mediaId,
// exactly as FewChat's next-post lock would (src/comments.ts lockNextPost), including the draft JSON.
export async function bindAutomation(_db: D1Database, _triggerId: number, _mediaId: string): Promise<void> {
  throw new Error("bindAutomation: not implemented");
}
