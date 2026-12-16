import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeD1 } from "./d1shim";
import * as db from "../src/db";
import { checkHealth, cronStep, failingSteps, recentProblems, webhookSeen } from "../src/health";
import worker from "../src/index";
import type { Env } from "../src/setter";

const MIN = 60_000;
const T = 1_800_000_000_000;
let pushes: { url: string; title: string | null; body: string }[] = [];
beforeEach(() => {
  pushes = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      pushes.push({ url, title: new Headers(init?.headers).get("Title"), body: String(init?.body) });
      return new Response("ok");
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());
const env = (topic: string | undefined = "secret-topic") => ({ DB: makeD1(), ALERT_TOPIC: topic }) as unknown as Env;

describe("phone alerts", () => {
  it("a quiet webhook alerts once an hour, not every minute", async () => {
    const e = env();
    await webhookSeen(e.DB, T);
    await checkHealth(e, T + 30 * MIN);
    expect(pushes).toHaveLength(0);
    await checkHealth(e, T + 61 * MIN);
    await checkHealth(e, T + 62 * MIN);
    expect(pushes).toHaveLength(1);
    expect(pushes[0].url).toBe("https://ntfy.sh/secret-topic");
    expect(pushes[0].title).toContain("webhook is quiet");
    await checkHealth(e, T + 122 * MIN); // an hour later, still quiet: again
    expect(pushes).toHaveLength(2);
  });

  it("three failed sends in 15 minutes alert with the last error; a comment backlog alerts too", async () => {
    const e = env();
    for (const i of [1, 2, 3])
      await e.DB.prepare(`INSERT INTO comments (comment_id, subscriber_id, text, status, error, created_at) VALUES (?1, 'x', 'AGENT', 'failed', 'instagram 400: boom', ?2)`).bind(`f${i}`, T - MIN).run();
    for (let i = 0; i < 51; i++)
      await e.DB.prepare(`INSERT INTO comments (comment_id, subscriber_id, text, status, created_at) VALUES (?1, 'x', 'AGENT', 'queued', ?2)`).bind(`q${i}`, T - 5 * MIN).run();
    await checkHealth(e, T);
    expect(pushes.map((p) => p.title)).toEqual(["Ecoa: 3 sends failed in 15 min", "Ecoa: 51 comment DMs waiting"]);
    expect(pushes[0].body).toContain("boom");
  });

  it("a cron step alerts after five failures in a row, and a success resets the count", async () => {
    const e = env();
    const boom = async () => {
      throw new Error("D1 read limit");
    };
    for (let i = 0; i < 4; i++) await cronStep(e, "setter", T + i * MIN, boom);
    expect(pushes).toHaveLength(0);
    await cronStep(e, "setter", T + 4 * MIN, async () => {});
    for (let i = 0; i < 5; i++) await cronStep(e, "setter", T + (5 + i) * MIN, boom);
    expect(pushes).toHaveLength(1);
    expect(pushes[0].body).toContain("D1 read limit");
  });

  it("without a topic nothing is sent", async () => {
    const e = env("");
    await webhookSeen(e.DB, T);
    await checkHealth(e, T + 2 * 60 * MIN);
    expect(pushes).toHaveLength(0);
    expect(await db.getSetting(e.DB, "alert_at:webhook")).toBeNull();
  });
});

// Rows the settings table really changed: an idle cron minute must not rewrite "0" over "0" for each of its ~19 steps.
function settingsChanges(d1: D1Database) {
  const changes: number[] = [];
  const spy = {
    prepare: (sql: string) => {
      const st = d1.prepare(sql);
      return {
        bind: (...p: unknown[]) => {
          const b = st.bind(...p);
          return {
            run: async () => {
              const r = await b.run();
              if (/settings/.test(sql)) changes.push(r.meta.changes);
              return r;
            },
            first: () => b.first(),
            all: () => b.all(),
          };
        },
      };
    },
    batch: d1.batch,
  } as unknown as D1Database;
  return { spy, total: () => changes.reduce((a, c) => a + c, 0) };
}

describe("cron step failure counter", () => {
  const boom = async () => {
    throw new Error("D1 read limit");
  };

  it("an idle run writes nothing to cron_fail", async () => {
    const e = env();
    const w = settingsChanges(e.DB);
    for (let i = 0; i < 3; i++) await cronStep({ ...e, DB: w.spy } as Env, "setter", T + i * MIN, async () => {});
    expect(w.total()).toBe(0);
    expect(await db.getSetting(e.DB, "cron_fail:setter")).toBeNull();
  });

  it("a failure is written and counted; the alert still comes at five in a row", async () => {
    const e = env();
    const w = settingsChanges(e.DB);
    const spied = { ...e, DB: w.spy } as Env;
    for (let i = 0; i < 4; i++) await cronStep(spied, "setter", T + i * MIN, boom);
    expect(await db.getSetting(e.DB, "cron_fail:setter")).toBe("4");
    expect(w.total()).toBe(4);
    expect(pushes).toHaveLength(0);
    await cronStep(spied, "setter", T + 4 * MIN, boom);
    expect(await db.getSetting(e.DB, "cron_fail:setter")).toBe("5");
    expect(pushes).toHaveLength(1);
  });

  it("a recovery resets the count once, then runs stay silent again", async () => {
    const e = env();
    const w = settingsChanges(e.DB);
    const spied = { ...e, DB: w.spy } as Env;
    await cronStep(spied, "setter", T, boom);
    await cronStep(spied, "setter", T + MIN, boom);
    const before = w.total();
    await cronStep(spied, "setter", T + 2 * MIN, async () => {});
    expect(await db.getSetting(e.DB, "cron_fail:setter")).toBe("0");
    expect(w.total()).toBe(before + 1);
    await cronStep(spied, "setter", T + 3 * MIN, async () => {});
    await cronStep(spied, "setter", T + 4 * MIN, async () => {});
    expect(w.total()).toBe(before + 1);
    await cronStep(spied, "setter", T + 5 * MIN, boom); // a new streak starts from zero
    expect(await db.getSetting(e.DB, "cron_fail:setter")).toBe("1");
  });

  it("with the failing steps read once, a step that was not failing asks the database nothing", async () => {
    const e = env();
    const w = settingsChanges(e.DB);
    const spied = { ...e, DB: w.spy } as Env;
    await cronStep(spied, "setter", T, boom);
    await cronStep(spied, "resume", T, boom);
    expect([...(await failingSteps(e.DB))].sort()).toEqual(["resume", "setter"]);
    const seen: string[] = [];
    const watching = { prepare: (sql: string) => (seen.push(sql), e.DB.prepare(sql)), batch: e.DB.batch } as unknown as D1Database;
    const snapshot = await failingSteps(e.DB);
    await cronStep({ ...e, DB: watching } as Env, "flow delays", T + MIN, async () => {}, snapshot);
    expect(seen).toEqual([]);
    await cronStep({ ...e, DB: watching } as Env, "setter", T + MIN, async () => {}, snapshot); // was failing: reset
    expect(await db.getSetting(e.DB, "cron_fail:setter")).toBe("0");
    expect(await db.getSetting(e.DB, "cron_fail:resume")).toBe("1");
  });

  it("an idle cron run reads the failing steps once and writes no cron_fail", async () => {
    const e = env();
    const seen: string[] = [];
    const watching = { prepare: (sql: string) => (seen.push(sql), e.DB.prepare(sql)), batch: e.DB.batch } as unknown as D1Database;
    const jobs: Promise<unknown>[] = [];
    await worker.scheduled({} as ScheduledController, { ...e, DB: watching, AUTOPILOT: "false", TRANSPORT: "meta", SKOOL_LINK: "https://x" } as Env, { waitUntil: (p: Promise<unknown>) => void jobs.push(p), passThroughOnException: () => {} } as unknown as ExecutionContext);
    await Promise.all(jobs);
    expect(seen.filter((s) => s.includes("cron_fail"))).toHaveLength(1);
    expect(seen.filter((s) => /^\s*UPDATE settings SET value = '0'/.test(s))).toEqual([]);
  });
});

describe("Home's delivery problems", () => {
  it("a refused comment DM counts once, with its comment; a real flow failure still shows as a flow message", async () => {
    const e = env();
    const REFUSED = "Error: instagram 400 code 100: The thread owner has archived or deleted this conversation, or the thread does not exist.";
    const comment = (id: string, who: string, status: string, error: string | null) =>
      e.DB.prepare(`INSERT INTO comments (comment_id, subscriber_id, text, trigger_id, status, error, created_at) VALUES (?1, ?2, 'STYLE', 49, ?3, ?4, ?5)`)
        .bind(id, who, status, error, T - 60 * MIN)
        .run();
    const send = (who: string, status: string, error: string | null, trigger = 49) =>
      e.DB.prepare(`INSERT INTO flow_sends (trigger_id, subscriber_id, status, error, created_at) VALUES (?1, ?2, ?3, ?4, ?5)`)
        .bind(trigger, who, status, error, T - 30 * MIN)
        .run();
    await comment("c1", "refused", "queued", REFUSED); // still waiting: its failed try is the comment DM's
    await send("refused", "failed", REFUSED);
    await comment("c2", "dmed", "repeat", null); // refused, then got it by DMing the keyword: nothing to report
    await send("dmed", "failed", REFUSED);
    await send("dmed", "sent", null);
    await comment("c3", "reached", "sent", null); // the DM went out, a later message failed: a real flow failure
    await send("reached", "sent", null);
    await send("reached", "failed", "Error: instagram 400: boom");
    await comment("c6", "retried", "sent", null); // refused once, then a retry got through: nothing to report
    await send("retried", "failed", REFUSED);
    await send("retried", "sent", null);
    await comment("c4", "gone", "failed", "Error: The requested user cannot be found.");
    await send("gone", "failed", "Error: The requested user cannot be found.");
    await send("dm-only", "failed", "Error: instagram 400: boom", 7); // a DM-keyword flow, no comment at all
    await comment("c5", "budget", "queued", null); // waiting on the hourly cap, not a failure

    const problems = await recentProblems(e.DB, T - 24 * 60 * MIN);
    const by = Object.fromEntries(problems.map((p) => [p.kind, p]));
    expect(Object.keys(by).sort()).toEqual(["comment DM", "comment DM waiting to retry", "flow message"]);
    expect(by["comment DM waiting to retry"].n).toBe(1);
    expect(by["comment DM waiting to retry"].detail).toContain("O Instagram está limitando conversas novas");
    expect(by["comment DM"].n).toBe(1);
    expect(by["flow message"].n).toBe(2);
    expect(by["flow message"].detail).toContain("boom");
  });
});
