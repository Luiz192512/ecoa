// The in-process bridge between the Hub and FewChat's DM engine (same Worker, same D1).
import { NEXT_POST } from "../comments";
import { fresh, inbound, reach } from "../home";
import type { DmMetrics } from "./types";

// DM metrics for [from, to), the same numbers the console Home page shows the admin (src/home.ts), for the Hub dashboards.
// clicked = people who tapped any button or quick reply: the numerator of Home's "Click-through rate" tile.
export async function dmMetrics(db: D1Database, from: number, to: number): Promise<DmMetrics> {
  const [i, newContacts, r] = [await inbound(db, "admin", from, to), await fresh(db, "admin", from, to), await reach(db, "admin", from, to)];
  const share = (n: number) => (r.people ? n / r.people : 0);
  return {
    from,
    to,
    messagesIn: i.msgs,
    people: i.people,
    newContacts,
    reach: r.people,
    opened: r.opened,
    clicked: r.tapped,
    replyRate: share(r.replied),
    ctr: share(r.tapped),
  };
}

// Binds a published Instagram post to a comment-to-DM automation: the trigger's media_id becomes mediaId,
// exactly as FewChat's next-post lock would (src/comments.ts lockNextPost), including the draft JSON.
// Only a trigger waiting for the next post can be bound; anything else bound elsewhere (or to every post) throws.
export async function bindAutomation(db: D1Database, triggerId: number, mediaId: string): Promise<void> {
  const t = await db.prepare(`SELECT media_id, source, enabled FROM triggers WHERE id = ?1 AND deleted_at IS NULL`).bind(triggerId).first<{ media_id: string | null; source: string; enabled: number }>();
  if (!t) throw new Error(`bindAutomation: automation ${triggerId} not found or in Trash`);
  // The same triggers lockNextPost would lock (src/comments.ts): a live comment automation, never one that is OFF.
  if (t.source !== "comment" || t.enabled !== 1) throw new Error(`bindAutomation: automation ${triggerId} is not a live comment automation`);
  if (t.media_id === mediaId) return;
  if (t.media_id !== NEXT_POST) throw new Error(`bindAutomation: automation ${triggerId} is already bound to ${t.media_id ?? "every post"}, not waiting for the next post`);
  // Same UPDATE as lockNextPost; its media_id guard makes us lose cleanly to a lock that got there first.
  const res = await db
    .prepare(
      `UPDATE triggers SET media_id = ?2, updated_at = ?3,
         draft = CASE WHEN json_extract(draft, '$.trigger.media_id') = ?4 THEN json_set(draft, '$.trigger.media_id', ?2) ELSE draft END
       WHERE id = ?1 AND media_id = ?4 AND source = 'comment' AND enabled = 1`,
    )
    .bind(triggerId, mediaId, Date.now(), NEXT_POST)
    .run();
  if (!res.meta.changes) throw new Error(`bindAutomation: automation ${triggerId} was bound to another post first`);
}
