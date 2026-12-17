import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeD1 } from "./d1shim";
import * as db from "../src/db";
import { checkHealth, waitingLeads } from "../src/health";
import type { Env } from "../src/setter";
import { idleInstall, MIN, runCron, watch } from "./cron_helpers";

beforeEach(() => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data: [] })))));
afterEach(() => vi.unstubAllGlobals());

describe("health reuses what the setter found", () => {
  const NOW = 1_800_000_000_000;
  async function lead(d1: D1Database, id: string, quietMin: number, extra = "") {
    await d1.prepare(`INSERT INTO leads (subscriber_id, status, last_inbound_at, created_at${extra ? ", ai_on" : ""}) VALUES (?1, 'active', ?2, ?2${extra ? ", 1" : ""})`).bind(id, NOW - quietMin * MIN).run();
    await d1.prepare(`INSERT INTO messages (subscriber_id, role, text, created_at) VALUES (?1, 'lead', 'oi', ?2)`).bind(id, NOW - quietMin * MIN).run();
  }
  const asked = (seen: string[]) => seen.filter((s) => s.includes("json_quote(b.text)") && s.includes("FROM leads l"));

  it("an idle run asks the database who is waiting for a draft once, not three times", async () => {
    const d1 = makeD1();
    await idleInstall(d1, Date.now());
    const w = watch(d1);
    await runCron(w.spy);
    expect(asked(w.seen)).toHaveLength(1);
  });

  it("with the AI on it is still one", async () => {
    const d1 = makeD1();
    await idleInstall(d1, Date.now());
    await db.setSetting(d1, "autopilot", "true");
    const w = watch(d1);
    await runCron(w.spy);
    expect(asked(w.seen)).toHaveLength(1);
  });

  it("gives the same counts from the setter's list as from asking, AI off", async () => {
    const d1 = makeD1();
    await lead(d1, "a", 40); // quiet 40 min, AI on for this thread: broken
    await lead(d1, "b", 40, "ai_on");
    await lead(d1, "c", 50); // waiting on the owner
    await lead(d1, "d", 10); // not 30 minutes yet
    const env = { DB: d1, AUTOPILOT: "false" } as unknown as Env;
    const own = await waitingLeads(env, NOW);
    const found = await db.leadsNeedingDraft(d1, NOW, 45_000, false);
    const w = watch(d1);
    expect(await waitingLeads({ ...env, DB: w.spy } as Env, NOW, found)).toEqual(own);
    expect(asked(w.seen)).toHaveLength(0);
    expect(own).toEqual({ broken: 1, offWaiting: 2 });
  });

  it("and with the AI on", async () => {
    const d1 = makeD1();
    await lead(d1, "a", 40);
    await lead(d1, "b", 40, "ai_on");
    await lead(d1, "d", 10);
    const env = { DB: d1, AUTOPILOT: "true" } as unknown as Env;
    const own = await waitingLeads(env, NOW);
    const found = await db.leadsNeedingDraft(d1, NOW, 45_000, false);
    expect(await waitingLeads(env, NOW, found)).toEqual(own);
    expect(own).toEqual({ broken: 2, offWaiting: 0 });
  });

  it("a setter that fails before it finds anyone does not hold health back: health asks for itself", async () => {
    const d1 = makeD1();
    await idleInstall(d1, Date.now());
    let first = true;
    const w = watch(d1, (sql) => (sql.includes("json_quote(b.text)") && first ? !(first = false) : false)); // the setter's own query fails once
    await runCron(w.spy);
    expect(await db.getSetting(d1, "cron_fail:setter")).toBe("1");
    expect(asked(w.seen)).toHaveLength(2); // health's two
  });

  it("a setter that is stuck is waited for only so long, then health asks for itself", async () => {
    vi.useFakeTimers();
    try {
      const d1 = makeD1();
      await idleInstall(d1, Date.now());
      const w = watch(d1);
      const stuck = new Promise<never>(() => {});
      const spy = {
        prepare: (sql: string) => (sql.includes("profile_at IS NULL") ? ({ bind: () => ({ all: () => stuck }) } as unknown) : w.spy.prepare(sql)), // the setter hangs here
        batch: w.spy.batch.bind(w.spy),
      } as unknown as D1Database;
      const run = runCron(spy);
      await vi.advanceTimersByTimeAsync(29_000);
      expect(asked(w.seen)).toHaveLength(0); // still waiting for the setter
      await vi.advanceTimersByTimeAsync(2_000);
      expect(asked(w.seen)).toHaveLength(2); // gave up and asked
      void run; // the stuck setter never ends, as in the real thing
    } finally {
      vi.useRealTimers();
    }
  });

  it("checkHealth without the list asks for itself", async () => {
    const d1 = makeD1();
    const w = watch(d1);
    await checkHealth({ DB: w.spy, AUTOPILOT: "false" } as unknown as Env, NOW);
    expect(asked(w.seen)).toHaveLength(2);
  });
});
