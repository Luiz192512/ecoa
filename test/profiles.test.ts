import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeD1 } from "./d1shim";
import * as db from "../src/db";
import { refreshProfiles } from "../src/profiles";
import type { Env } from "../src/setter";

const NOW = Date.UTC(2026, 11, 15, 15, 0);
const DAY = 24 * 60 * 60 * 1000;
let looked: string[] = [];
beforeEach(() => {
  looked = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      looked.push(new URL(url).pathname.split("/").pop()!);
      return new Response(JSON.stringify({ username: "u" }), { headers: { "content-type": "application/json" } });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

async function setup() {
  const DB = makeD1();
  await db.setSetting(DB, "ig_token", "IGAAtest");
  const lead = (id: string, at: number, over: { profile_at?: number | null; members?: string | null } = {}) =>
    DB.prepare(`INSERT INTO leads (subscriber_id, created_at, last_at, profile_at, members) VALUES (?1, ?2, ?2, ?3, ?4)`)
      .bind(id, at, over.profile_at ?? null, over.members ?? null)
      .run();
  return { env: { DB } as unknown as Env, lead };
}

describe("refreshProfiles", () => {
  it("looks up leads never looked up (newest thread first) and stale ones, never fresh ones or group chats", async () => {
    const { env, lead } = await setup();
    await lead("old-null", NOW - 9 * DAY);
    await lead("new-null", NOW - 1 * DAY);
    await lead("stale", NOW - 20 * DAY, { profile_at: NOW - 4 * DAY });
    await lead("fresh", NOW - 20 * DAY, { profile_at: NOW - 1 * DAY });
    await lead("group", NOW - 1 * DAY, { members: "[]" });
    await lead("group-stale", NOW - 1 * DAY, { members: "[]", profile_at: NOW - 9 * DAY });
    await refreshProfiles(env, NOW);
    expect(looked).toEqual(["new-null", "old-null", "stale"]);
  });

  it("does at most 40 lookups a minute, never-looked-up first, the stalest of the stale ones first", async () => {
    const { env, lead } = await setup();
    for (let i = 0; i < 38; i++) await lead(`n${i}`, NOW - i * 1000);
    await lead("s-a", NOW, { profile_at: NOW - 5 * DAY });
    await lead("s-b", NOW, { profile_at: NOW - 9 * DAY });
    await lead("s-c", NOW, { profile_at: NOW - 7 * DAY });
    await refreshProfiles(env, NOW);
    expect(looked).toHaveLength(40);
    expect(looked.slice(0, 37)).toEqual(Array.from({ length: 37 }, (_, i) => `n${i}`));
    expect(looked.slice(37)).toEqual(["s-b", "s-c", "s-a"]);

    looked = [];
    await refreshProfiles(env, NOW + 60_000); // what's left, and nothing twice
    expect(looked).toEqual(["n37"]);
  });

  it("a flood of never-looked-up leads can't starve the stale ones: a quarter of the batch is theirs", async () => {
    const { env, lead } = await setup();
    for (let i = 0; i < 45; i++) await lead(`n${i}`, NOW - i * 1000);
    for (let i = 0; i < 15; i++) await lead(`s${i}`, NOW, { profile_at: NOW - (20 - i) * DAY });
    await refreshProfiles(env, NOW);
    expect(looked).toHaveLength(40);
    expect(looked.slice(0, 30)).toEqual(Array.from({ length: 30 }, (_, i) => `n${i}`));
    expect(looked.slice(30)).toEqual(Array.from({ length: 10 }, (_, i) => `s${i}`));
  });

  it("room the stale ones don't use goes to never-looked-up leads, and the other way round", async () => {
    const { env, lead } = await setup();
    for (let i = 0; i < 45; i++) await lead(`n${i}`, NOW - i * 1000);
    await lead("s0", NOW, { profile_at: NOW - 9 * DAY });
    await refreshProfiles(env, NOW);
    expect(looked).toHaveLength(40);
    expect(looked[39]).toBe("s0");

    looked = [];
    const b = await setup();
    for (let i = 0; i < 3; i++) await b.lead(`n${i}`, NOW - i * 1000);
    for (let i = 0; i < 60; i++) await b.lead(`s${i}`, NOW, { profile_at: NOW - (100 - i) * DAY });
    await refreshProfiles(b.env, NOW);
    expect(looked).toHaveLength(40);
    expect(looked.slice(0, 3)).toEqual(["n0", "n1", "n2"]);
  });
});
