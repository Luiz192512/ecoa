import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeD1 } from "./d1shim";
import * as db from "../src/db";
import { LOGIN_KEYS, PAGE_KEYS, readKeys, Settings } from "../src/settings";
import { syncComments } from "../src/comment_sync";
import type { Env } from "../src/setter";
import { idleInstall, MIN, runCron, watch } from "./cron_helpers";

const SINGLE_READ = "SELECT value FROM settings WHERE key = ?1"; // db.getSetting

beforeEach(() => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data: [] })))));
afterEach(() => vi.unstubAllGlobals());

const settingsReads = (seen: string[]) => seen.filter((s) => /FROM settings/.test(s));

describe("the cron's one read of settings", () => {
  it("an idle run asks for settings once, in a batch, and never one key at a time", async () => {
    const d1 = makeD1();
    await idleInstall(d1, Date.now());
    const w = watch(d1);
    await runCron(w.spy);
    const reads = settingsReads(w.seen);
    expect(reads.filter((s) => s.includes(SINGLE_READ))).toEqual([]);
    expect(reads.filter((s) => /\bIN \(/.test(s))).toHaveLength(1);
    expect(reads.filter((s) => /FROM settings WHERE key >= 'cron_fail:'/.test(s))).toEqual([]); // the failing steps came in the same read
  });

  it("without the snapshot a step still reads its own keys (the old behaviour for everyone else)", async () => {
    const d1 = makeD1();
    await db.setSetting(d1, "ig_token", "IGAAtest");
    expect(await db.getSetting(d1, "ig_token")).toBe("IGAAtest");
    const w = watch(d1);
    await db.getSetting(w.spy, "ig_token");
    await db.setSetting(w.spy, "x", "1");
    expect(w.seen.filter((s) => s.includes(SINGLE_READ))).toHaveLength(1);
  });

  it("a key a step wrote is what the next step reads, and it is in the database too", async () => {
    const d1 = makeD1();
    await db.setSetting(d1, "comments_sync_at", "1");
    const snap = await Settings.load(d1);
    expect(await snap.get("comments_sync_at")).toBe("1");
    await db.setSetting(d1, "comments_sync_at", "2", snap);
    expect(await db.getSetting(d1, "comments_sync_at", snap)).toBe("2");
    expect(await db.getSetting(d1, "comments_sync_at")).toBe("2");
  });

  it("the second step to ask is answered from the snapshot, with no read", async () => {
    const d1 = makeD1();
    const now = 1_800_000_000_000;
    await db.setSetting(d1, "ig_token", "IGAAtest");
    await db.setSetting(d1, "comments_watermark", String(now - 5 * MIN));
    const snap = await Settings.load(d1);
    const w = watch(d1);
    const env = { DB: w.spy } as unknown as Env;
    await syncComments(env, now, snap); // passes the gate, finds no trigger, and stamps comments_sync_at
    const after = w.seen.length;
    expect(await syncComments(env, now + 1_000, snap)).toBe(0); // the gate reads what the first one wrote
    expect(w.seen.slice(after).filter((s) => /settings/.test(s))).toEqual([]);
  });

  it("keys with a changing name are never held: they are read from the database each time", async () => {
    const d1 = makeD1();
    const snap = await Settings.load(d1);
    await db.setSetting(d1, "alert_at:webhook", "5"); // written by something else after the snapshot
    expect(await snap.get("alert_at:webhook")).toBe("5");
    await snap.set("login_fail:1.2.3.4", "1:1");
    expect(await db.getSetting(d1, "login_fail:1.2.3.4")).toBe("1:1");
    await db.setSetting(d1, "login_fail:1.2.3.4", "2:1");
    expect(await snap.get("login_fail:1.2.3.4")).toBe("2:1");
  });

  it("loads only the fixed keys, never the table: a login_fail row per address stays out", async () => {
    const d1 = makeD1();
    for (let i = 0; i < 50; i++) await db.setSetting(d1, `login_fail:10.0.0.${i}`, "1:1");
    const w = watch(d1);
    await Settings.load(w.spy);
    expect(w.seen).toHaveLength(1);
    expect(w.seen[0]).toMatch(/\bIN \(/);
    expect(w.seen[0]).not.toMatch(/LIKE|FROM settings\s*$/);
  });

  it("the one read is a seek on the settings key, not a scan of a table with a row per address", async () => {
    const w = watch(makeD1());
    await Settings.load(w.spy);
    const keys = w.seen[0].match(/\?\d+/g)!.map(() => "x");
    const { results } = await makeD1().prepare(`EXPLAIN QUERY PLAN ${w.seen[0]}`).bind(...keys).all<{ detail: string }>();
    expect(results.map((r) => r.detail).filter((d) => /^SCAN settings/.test(d))).toEqual([]);
  });

  it("if the one read fails, the run still goes and every step reads for itself", async () => {
    const d1 = makeD1();
    const now = Date.now();
    await idleInstall(d1, now);
    const w = watch(d1, (sql) => /cron_fail/.test(sql) && /\bIN \(/.test(sql)); // the snapshot's query
    await runCron(w.spy);
    const reads = settingsReads(w.seen);
    expect(reads.some((s) => s.includes(SINGLE_READ))).toBe(true); // ig_token, asked by the steps that need it
    expect(await db.getSetting(d1, "cron_fail:setter")).toBeNull(); // and nothing counted as failing
  });

  it("a failed one read is recorded as an error, and the run goes on", async () => {
    const d1 = makeD1();
    await idleInstall(d1, Date.now());
    const w = watch(d1, (sql) => /cron_fail/.test(sql) && /\bIN \(/.test(sql));
    await runCron(w.spy);
    const row = await d1.prepare(`SELECT kind, detail FROM errors WHERE kind = 'settings snapshot'`).first<{ kind: string; detail: string }>();
    expect(row?.detail).toContain("hidden by the test");
    expect(w.seen.some((s) => /FROM leads l/.test(s))).toBe(true); // the setter still ran
  });

  it("every key login and ensurePage read is one the snapshot loads", async () => {
    const snap = await Settings.load(makeD1());
    for (const k of [...LOGIN_KEYS, ...PAGE_KEYS]) expect(snap.holds(k), k).toBe(true);
  });

  it("readKeys asks the database for a key the snapshot did not load, and reads the loaded ones from it", async () => {
    const d1 = makeD1();
    await db.setSetting(d1, "ig_token", "IGAAtest");
    await db.setSetting(d1, "some_new_key", "v");
    const snap = await Settings.load(d1);
    await db.setSetting(d1, "ig_token", "changed-after-load"); // the snapshot answers with what it loaded
    const w = watch(d1);
    const s = await readKeys(w.spy, ["ig_token", "some_new_key", "unset_key"], snap);
    expect([s.get("ig_token"), s.get("some_new_key"), s.get("unset_key")]).toEqual(["IGAAtest", "v", undefined]);
    expect(w.seen).toHaveLength(1);
    expect(w.seen[0]).toContain("?2");
    expect(w.seen[0]).not.toContain("?3"); // one list of the two keys the snapshot lacks
  });

  it("the failing steps in the snapshot are the ones with a streak", async () => {
    const d1 = makeD1();
    await db.setSetting(d1, "cron_fail:setter", "2");
    await db.setSetting(d1, "cron_fail:resume", "0");
    const snap = await Settings.load(d1);
    expect([...snap.failing]).toEqual(["setter"]);
  });
});
