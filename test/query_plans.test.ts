// The cron runs these every minute (and the Inbox on every load). On 2026-11-27 a viral reel put a few thousand leads
// inside the 24h window and each of these scanned per lead: 4.45B rows read in 10 hours and two database resets.
// Each test records the SQL a code path really sends and checks SQLite's plan for it: no full scan of a big table and
// none of the index choices that read whole tables that day. migrations/read_indexes.sql holds the indexes.
import { describe, expect, it, vi } from "vitest";
import { makeD1 } from "./d1shim";
import { leadsNeedingFollowUp, resumeManualPauses } from "../src/autonomy";
import { runBroadcasts } from "../src/broadcast";
import { aiPage, inboxPage } from "../src/dashboard";
import * as db from "../src/db";
import { handleRead } from "../src/flows";
import { checkHealth, recentProblems } from "../src/health";
import { homePage } from "../src/home";
import { graphStats } from "../src/graph";
import { learnFromHandoffs } from "../src/learn";
import { refreshProfiles } from "../src/profiles";
import { automationsBody } from "../src/admin_flows";
import worker from "../src/index";
import type { Env } from "../src/setter";
import { originOf } from "../src/thread_view";

const NOW = Date.UTC(2026, 10, 27, 12, 0);
const BIG = new Set(["leads", "l", "messages", "m", "b", "flow_starts", "s", "flow_runs", "r", "drafts", "d", "h", "flow_sends", "comments"]);
const WRONG = [
  /USING INDEX messages_by_mid/, // `mid IS NULL` on the unique index = every unmatched message
  /drafts_by_status/, // every sent draft, for each lead
  /sqlite_autoindex_flow_starts_1 \(trigger_id>\?\)/, // "ran any automation": the whole table, for each lead
  /flow_runs_due \(status=\?\)$/, // every scheduled run, for each lead
];

function recording() {
  const d1 = makeD1();
  const sql: string[] = [];
  const spy = { prepare: (s: string) => (sql.push(s), d1.prepare(s)), batch: d1.batch } as unknown as D1Database;
  return { d1, spy, sql };
}

async function problems(d1: D1Database, statements: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const s of statements) {
    const { results } = await d1.prepare(`EXPLAIN QUERY PLAN ${s}`).all<{ detail: string }>();
    for (const { detail } of results) {
      const scan = detail.match(/^SCAN (\w+)$/);
      if ((scan && BIG.has(scan[1])) || WRONG.some((w) => w.test(detail))) out.push(`${detail}  <=  ${s.replace(/\s+/g, " ").slice(0, 120)}`);
    }
  }
  return out;
}

function env(DB: D1Database): Env {
  return { DB, ADMIN_PASSWORD: "pw", REVIEW_PASSWORD: "rv", AUTOPILOT: "false", TRANSPORT: "meta", SKOOL_LINK: "https://x" } as Env;
}

describe("hot queries stay on indexes", () => {
  it("setter drafts and the health check's waiting count", async () => {
    const { d1, spy, sql } = recording();
    await db.leadsNeedingDraft(spy, NOW, 45_000, false);
    await db.leadsNeedingDraft(spy, NOW, 45_000, true);
    expect(await problems(d1, sql)).toEqual([]);
  });

  // Index names are in migrations/perf_1_indexes.sql. The old single query walked leads_by_recent end to end every minute.
  it("the profile refresh seeks its two indexes instead of walking every lead", async () => {
    const { d1, spy, sql } = recording();
    await db.setSetting(d1, "ig_token", "IGAAtest");
    await refreshProfiles(env(spy), NOW);
    const looks = sql.filter((s) => s.includes("profile_at"));
    expect(looks.length).toBe(2); // none pending, so the second still runs for the stale ones
    for (const s of looks) {
      const { results } = await d1.prepare(`EXPLAIN QUERY PLAN ${s}`).all<{ detail: string }>();
      const plan = results.map((r) => r.detail).join(" | ");
      expect(plan).not.toMatch(/TEMP B-TREE/);
      if (s.includes("profile_at IS NULL")) expect(plan).toMatch(/SCAN leads USING INDEX leads_unprofiled/); // the partial index holds only unlooked-up leads, in the order wanted, so the LIMIT stops it
      else expect(plan).toMatch(/SEARCH leads USING INDEX leads_by_profile/);
    }
    expect(await problems(d1, looks)).toEqual([]);
  });

  // migrations/perf_1_indexes.sql: what each added index is for, found by the SQL the real code path sends.
  const planOf = async (d1: D1Database, s: string) =>
    (await d1.prepare(`EXPLAIN QUERY PLAN ${s}`).all<{ detail: string }>()).results.map((r) => r.detail).join(" | ");

  it("Home's new contacts, DM reach and runs by trigger seek the created_at indexes", async () => {
    const { d1, spy, sql } = recording();
    await homePage(env(spy), "admin", "30d", NOW, 0);
    const pick = (re: RegExp) => {
      const hit = sql.filter((s) => re.test(s));
      expect(hit.length).toBeGreaterThan(0);
      return hit;
    };
    for (const s of pick(/FROM leads l WHERE l\.created_at >= \?1/)) expect(await planOf(d1, s)).toMatch(/leads_by_created/);
    // The one-sided "top automations" query (`trigger_id > 0` and only a lower bound) still takes flow_sends_by_trigger.
    for (const s of pick(/FROM flow_sends s JOIN leads l[^]*s\.created_at < \?3/)) expect(await planOf(d1, s)).toMatch(/flow_sends_by_created/);
    for (const s of pick(/FROM flow_starts f JOIN triggers t/)) expect(await planOf(d1, s)).toMatch(/flow_starts_by_created/);
  });

  it("a thread's click count seeks by lead, and the AI page's flagged count seeks the flagged leads", async () => {
    const { d1, spy, sql } = recording();
    await d1.prepare(`INSERT INTO leads (subscriber_id, created_at) VALUES ('1', ?1)`).bind(NOW).run();
    await inboxPage(env(spy), "admin", new URLSearchParams(""), NOW, await db.getLead(d1, "1"));
    await aiPage(env(spy), "admin", "30d", NOW);
    const clicks = sql.filter((s) => /FROM clicks WHERE subscriber_id = \?1/.test(s));
    const flagged = sql.filter((s) => /FROM leads l WHERE l\.status = 'flagged'/.test(s));
    expect(clicks.length + flagged.length).toBe(2);
    expect(await planOf(d1, clicks[0])).toMatch(/clicks_by_lead/);
    expect(await planOf(d1, flagged[0])).toMatch(/leads_flagged/);
  });

  // Not the plain (status, created_at) the report suggested: nearly every row is 'sent' or 'ignored', and an index led
  // by status would be picked by queries on those (see flow_sends_failed in read_indexes.sql). Partial ones can't be.
  it("the health checks read only the failed comments and drafts", async () => {
    const { d1, spy, sql } = recording();
    await checkHealth({ DB: spy } as unknown as Env, NOW);
    await recentProblems(spy, NOW - 15 * 60_000);
    const failed = sql.filter((s) => /FROM (comments|drafts) WHERE status = 'failed' AND created_at > \?1/.test(s));
    expect(failed.length).toBe(2); // the health check's own count, and Home's list of problems
    for (const s of failed) {
      const plan = await planOf(d1, s);
      expect(plan).toMatch(/comments_failed/);
      expect(plan).toMatch(/drafts_failed/);
      expect(plan).not.toMatch(/drafts_by_status/);
    }
  });

  it("handoffs waiting to be learned from", async () => {
    const { d1, spy, sql } = recording();
    await d1.prepare(`INSERT INTO leads (subscriber_id, created_at) VALUES ('1', ?1)`).bind(NOW).run();
    await d1.prepare(`INSERT INTO drafts (subscriber_id, after_message_id, action, bubbles, status, created_at) VALUES ('1', 0, 'handoff', '[]', 'sent', ?1)`).bind(NOW - 60_000).run();
    await learnFromHandoffs(env(spy), NOW, async () => []);
    expect(sql.some((s) => s.includes("SELECT MIN(created_at) AS at FROM drafts"))).toBe(true); // the per-handoff lookups ran
    expect(sql.some((s) => s.includes("d.learned_at IS NULL"))).toBe(true);
    expect(await problems(d1, sql)).toEqual([]);
  });

  it("follow-ups and auto-resume", async () => {
    const { d1, spy, sql } = recording();
    await leadsNeedingFollowUp(spy, NOW, false);
    await resumeManualPauses(spy, NOW);
    expect(sql.some((s) => s.includes("paused_reason = 'manual_reply' AND paused_at"))).toBe(true);
    expect(await problems(d1, sql)).toEqual([]);
  });

  it("an echo claiming our own unmatched bubble", async () => {
    const { d1, spy, sql } = recording();
    await db.recordEcho(spy, "1", "hey", "mid-1", NOW);
    expect(await problems(d1, sql)).toEqual([]);
  });

  it("the Automations list's 7-day numbers and linked posts", async () => {
    const { d1, spy, sql } = recording();
    await automationsBody(env(spy), new Request("https://x/admin/automations"), "admin", new Map(), NOW);
    const added = sql.filter((s) => s.includes("s.created_at >= ?1") || s.includes("hub_post_automations") || s.includes("external_id IN"));
    expect(added.length).toBe(3);
    expect(await problems(d1, added)).toEqual([]);
  });

  it("broadcast audiences, from a list and from any automation", async () => {
    const { d1, spy, sql } = recording();
    const b = { per_min: 5, cap: 100, status: "paused" };
    await db.setSetting(d1, "broadcast:50", JSON.stringify({ ...b, from: [43, 44], skip: ["member"] }));
    await db.setSetting(d1, "broadcast:52", JSON.stringify({ ...b, from: "any", not_from: [43, 50] }));
    await db.setSetting(d1, "broadcast:51", JSON.stringify({ ...b, tag: "black friday" }));
    await runBroadcasts(env(spy), NOW);
    expect(sql.filter((s) => s.includes("FROM leads l")).length).toBe(3);
    expect(await problems(d1, sql)).toEqual([]);
  });

  it("the Inbox list walks leads newest first instead of sorting all of them", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const { d1, spy, sql } = recording();
    const req = new Request("https://x/admin/inbox", { headers: { Authorization: `Basic ${btoa("owner:pw")}` } });
    try {
      await worker.fetch(req, env(spy), { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext);
    } finally {
      vi.useRealTimers();
    }
    const list = sql.filter((s) => s.includes("ORDER BY COALESCE(l.last_at, l.created_at) DESC"));
    expect(list.length).toBe(1);
    expect(await problems(d1, list)).toEqual([]);
  });

  it("the Inbox's unread and needs-you tabs, and a thread's origin, seek by lead", async () => {
    const { d1, spy, sql } = recording();
    await d1.prepare(`INSERT INTO messages (subscriber_id, role, text, created_at) VALUES ('1', 'lead', 'oi', ?1)`).bind(NOW).run();
    await inboxPage(env(spy), "admin", new URLSearchParams("tab=unread"), NOW);
    await inboxPage(env(spy), "admin", new URLSearchParams("tab=you"), NOW);
    await originOf(spy, "1");
    await db.markRead(spy, "1");
    const mine = sql.filter((s) => s.includes("ORDER BY COALESCE(l.last_at, l.created_at) DESC") || /FROM comments c|FROM flow_starts f|ORDER BY created_at, id|SET read_msg_id/.test(s));
    expect(mine.length).toBe(6);
    expect((await problems(d1, mine)).filter((p) => !p.startsWith("SCAN f "))).toEqual([]);
  });

  // Nearly every flow_sends row is 'sent', so an index led by status reads the whole table for these. A plain
  // (status, created_at) index for the health checks once took them over; the partial ones can't.
  it("read receipts and card stats stay on their lead and automation indexes", async () => {
    const { d1, spy, sql } = recording();
    await handleRead(spy, { lead_id: "1", mid: "m1", at: NOW });
    await graphStats(spy, 49);
    const sent = sql.filter((s) => /\bflow_sends\b[^(]*WHERE[^(]*status = 'sent'/.test(s));
    expect(sent.length).toBeGreaterThanOrEqual(2);
    for (const s of sent) {
      const { results } = await d1.prepare(`EXPLAIN QUERY PLAN ${s}`).all<{ detail: string }>();
      const uses = results.map((r) => r.detail).filter((x) => /flow_sends|\bs\b USING/.test(x));
      expect(uses.join(" | ")).toMatch(/flow_sends_by_(lead|trigger)/);
    }
  });
});
