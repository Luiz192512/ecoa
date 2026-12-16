// Records the SQL that test/query_plans.test.ts's code paths really send (same calls, same stand-in D1), so run.mjs
// can ask the object's SQLite and the local D1 for each statement's plan. Writes out/hot-queries.json.
// Named .spike.ts so the repo's `npm test` never picks it up; run with `npm run collect`.
import { mkdirSync, writeFileSync } from "node:fs";
import { it, vi } from "vitest";
import { makeD1 } from "../../../../test/d1shim";
import { leadsNeedingFollowUp, resumeManualPauses } from "../../../../src/autonomy";
import { runBroadcasts } from "../../../../src/broadcast";
import { aiPage, inboxPage } from "../../../../src/dashboard";
import * as db from "../../../../src/db";
import { handleRead } from "../../../../src/flows";
import { checkHealth, recentProblems } from "../../../../src/health";
import { homePage } from "../../../../src/home";
import { graphStats } from "../../../../src/graph";
import { learnFromHandoffs } from "../../../../src/learn";
import { refreshProfiles } from "../../../../src/profiles";
import { automationsBody } from "../../../../src/admin_flows";
import worker from "../../../../src/index";
import type { Env } from "../../../../src/setter";
import { originOf } from "../../../../src/thread_view";

const NOW = Date.UTC(2026, 10, 27, 12, 0);
const env = (DB: D1Database) => ({ DB, ADMIN_PASSWORD: "pw", REVIEW_PASSWORD: "rv", AUTOPILOT: "false", TRANSPORT: "meta", SKOOL_LINK: "https://x" }) as Env;

it("collects the hot SQL", async () => {
  const groups: Record<string, string[]> = {};
  const rec = async (name: string, f: (spy: D1Database, d1: D1Database) => Promise<unknown>) => {
    const d1 = makeD1();
    const sql: string[] = [];
    const spy = { prepare: (s: string) => (sql.push(s), d1.prepare(s)), batch: d1.batch } as unknown as D1Database;
    await f(spy, d1);
    groups[name] = [...new Set(sql)].filter((s) => /^\s*(SELECT|WITH|UPDATE|DELETE|INSERT)/i.test(s));
  };
  await rec("setter drafts", async (spy) => (await db.leadsNeedingDraft(spy, NOW, 45_000, false), db.leadsNeedingDraft(spy, NOW, 45_000, true)));
  await rec("profile refresh (src/profiles.ts)", async (spy, d1) => (await db.setSetting(d1, "ig_token", "IGAAtest"), refreshProfiles(env(spy), NOW)));
  await rec("home", (spy) => homePage(env(spy), "admin", "30d", NOW, 0));
  await rec("inbox + ai page", async (spy, d1) => {
    await d1.prepare(`INSERT INTO leads (subscriber_id, created_at) VALUES ('1', ?1)`).bind(NOW).run();
    await inboxPage(env(spy), "admin", new URLSearchParams(""), NOW, await db.getLead(d1, "1"));
    await aiPage(env(spy), "admin", "30d", NOW);
  });
  await rec("health", async (spy) => (await checkHealth({ DB: spy } as unknown as Env, NOW), recentProblems(spy, NOW - 15 * 60_000)));
  await rec("learn", async (spy, d1) => {
    await d1.prepare(`INSERT INTO leads (subscriber_id, created_at) VALUES ('1', ?1)`).bind(NOW).run();
    await d1.prepare(`INSERT INTO drafts (subscriber_id, after_message_id, action, bubbles, status, created_at) VALUES ('1', 0, 'handoff', '[]', 'sent', ?1)`).bind(NOW - 60_000).run();
    await learnFromHandoffs(env(spy), NOW, async () => []);
  });
  await rec("follow-ups + auto-resume", async (spy) => (await leadsNeedingFollowUp(spy, NOW, false), resumeManualPauses(spy, NOW)));
  await rec("echo", (spy) => db.recordEcho(spy, "1", "hey", "mid-1", NOW));
  await rec("automations list", (spy) => automationsBody(env(spy), new Request("https://x/admin/automations"), "admin", new Map(), NOW));
  await rec("broadcasts", async (spy, d1) => {
    const b = { per_min: 5, cap: 100, status: "paused" };
    await db.setSetting(d1, "broadcast:50", JSON.stringify({ ...b, from: [43, 44], skip: ["member"] }));
    await db.setSetting(d1, "broadcast:52", JSON.stringify({ ...b, from: "any", not_from: [43, 50] }));
    await db.setSetting(d1, "broadcast:51", JSON.stringify({ ...b, tag: "black friday" }));
    await runBroadcasts(env(spy), NOW);
  });
  await rec("inbox list (worker.fetch)", async (spy) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    try {
      const req = new Request("https://x/admin/inbox", { headers: { Authorization: `Basic ${btoa("owner:pw")}` } });
      await worker.fetch(req, env(spy), { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext);
    } finally {
      vi.useRealTimers();
    }
  });
  await rec("inbox tabs + origin", async (spy, d1) => {
    await d1.prepare(`INSERT INTO messages (subscriber_id, role, text, created_at) VALUES ('1', 'lead', 'oi', ?1)`).bind(NOW).run();
    await inboxPage(env(spy), "admin", new URLSearchParams("tab=unread"), NOW);
    await inboxPage(env(spy), "admin", new URLSearchParams("tab=you"), NOW);
    await originOf(spy, "1");
    await db.markRead(spy, "1");
  });
  await rec("read receipts + card stats", async (spy) => (await handleRead(spy, { lead_id: "1", mid: "m1", at: NOW }), graphStats(spy, 49)));
  mkdirSync(new URL("./out/", import.meta.url), { recursive: true });
  writeFileSync(new URL("./out/hot-queries.json", import.meta.url), JSON.stringify(groups, null, 1));
  console.log(Object.entries(groups).map(([k, v]) => `${k}: ${v.length}`).join("\n"));
});
