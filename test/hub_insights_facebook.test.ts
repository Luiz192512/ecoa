import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeD1 } from "./d1shim";
import { facebook } from "../src/hub/net/facebook";
import type { HubEnv, SocialAccount, TokenSet } from "../src/hub/types";

const PT = "PAGEtokenSECRET";
const NOW = Date.UTC(2026, 11, 8, 15); // 12:00 in Brasília, 2026-12-08
const DAY = 86_400_000;
const tokens: TokenSet = { access: PT, expiresAt: null, extra: { pageId: "PAGE" } };
const account = (id = "a1"): SocialAccount => ({ id, workspaceId: "default", network: "facebook", externalId: "PAGE", name: "Loja", avatarUrl: null, status: "ok", scopes: [], tokenExpiresAt: null, dmEngine: false });
const err = (code: number) => ({ error: { message: `bad ${PT}`, code } });
const series = (values: [string, number][]) => ({ data: [{ values: values.map(([end_time, value]) => ({ end_time, value })) }] });

function stub(routes: Record<string, (q: URLSearchParams) => unknown>) {
  const calls: { url: URL; auth: string }[] = [];
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    calls.push({ url, auth: (init?.headers as Record<string, string>)?.Authorization });
    const path = url.pathname.replace("/v26.0", "");
    const metric = url.searchParams.get("metric");
    const route = routes[metric ? `${path}?${metric}` : path];
    const body = (route ? route(url.searchParams) : err(100)) as { error?: unknown };
    return new Response(JSON.stringify(body), { status: body.error ? 400 : 200 });
  });
  return calls;
}

function seed(env: HubEnv) {
  const db = env.DB;
  const run = (sql: string, ...p: unknown[]) => db.prepare(sql).bind(...p).run();
  return Promise.all([
    run("INSERT INTO hub_accounts (id, workspace_id, network, external_id, name, created_at, updated_at) VALUES ('a1','default','facebook','PAGE','Loja',0,0)"),
    run("INSERT INTO hub_accounts (id, workspace_id, network, external_id, name, created_at, updated_at) VALUES ('a2','default','facebook','OTHER','Outra',0,0)"),
    run("INSERT INTO hub_posts (id, workspace_id, created_at, updated_at) VALUES ('p1','default',0,0)"),
  ]).then(() =>
    Promise.all(
      [
        ["v1", "a1", "published", "PAGE_1", NOW - DAY], // counted
        ["v2", "a1", "published", null, NOW - DAY], // no external id
        ["v3", "a1", "failed", "PAGE_3", NOW - DAY], // not published
        ["v4", "a2", "published", "OTHER_4", NOW - DAY], // another account
        ["v5", "a1", "published", "PAGE_5", NOW - 30 * DAY], // older than since - 7 days
      ].map(([id, acc, status, ext, at]) =>
        run("INSERT INTO hub_variants (id, post_id, account_id, status, external_id, published_at) VALUES (?,'p1',?,?,?,?)", id, acc, status, ext, at),
      ),
    ),
  );
}

let env: HubEnv;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  env = { DB: makeD1() } as unknown as HubEnv;
  await seed(env);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("facebook insights", () => {
  it("buckets Meta's days into Brasília days, keeps metrics when one is refused, and reads only this account's published posts", async () => {
    const calls = stub({
      "/PAGE/insights?page_follows": () => series([["2026-12-07T08:00:00+0000", 100], ["2026-12-08T08:00:00+0000", 102]]),
      "/PAGE/insights?page_media_view": (q) => (expect(q.get("period")).toBe("day"), series([["2026-12-07T08:00:00+0000", 500], ["2026-12-08T08:00:00+0000", 700]])),
      "/PAGE/insights?page_total_media_view_unique": () => err(100), // deprecated: refused
      "/PAGE/insights?page_post_engagements": () => series([["2026-12-08T08:00:00+0000", 40]]),
      "/PAGE_1": () => ({ reactions: { summary: { total_count: 12 } }, comments: { summary: { total_count: 3 } } }),
      "/PAGE_1/insights?post_media_view": () => ({ data: [{ values: [{ value: 900 }] }] }),
      "/PAGE_1/insights?post_total_media_view_unique": () => err(100),
    });
    const rows = await facebook.insights(env, account(), tokens, NOW - 3 * DAY);
    expect(rows).toEqual([
      { kind: "account", refId: "a1", day: "2026-12-06", metrics: { followers: 100, views: 500 } },
      { kind: "account", refId: "a1", day: "2026-12-07", metrics: { followers: 102, views: 700, engagements: 40 } },
      { kind: "post", refId: "v1", day: "2026-12-08", metrics: { likes: 12, comments: 3, shares: 0, views: 900 } },
    ]);
    expect(calls.every((c) => c.auth === `Bearer ${PT}` && !c.url.search.includes(PT))).toBe(true);
    expect(calls.some((c) => /PAGE_3|PAGE_5|OTHER_4/.test(c.url.pathname))).toBe(false);
  });

  it("falls back to followers_count for today when page_follows is refused", async () => {
    stub({
      "/PAGE": (q) => (expect(q.get("fields")).toBe("followers_count"), { followers_count: 77 }),
      "/PAGE_1": () => err(100),
    });
    expect(await facebook.insights(env, account(), tokens, NOW - DAY)).toEqual([{ kind: "account", refId: "a1", day: "2026-12-08", metrics: { followers: 77 } }]);
  });

  it("throws auth: on an expired or revoked token, without the token", async () => {
    stub({ "/PAGE/insights?page_follows": () => err(190) });
    await expect(facebook.insights(env, account(), tokens, NOW - DAY)).rejects.toThrow(/^auth: .*code 190/);
    stub({ "/PAGE/insights?page_follows": () => err(102) });
    const e = await facebook.insights(env, account(), tokens, NOW - DAY).catch((x: Error) => x);
    expect((e as Error).message).toMatch(/^auth:/);
    expect((e as Error).message).not.toContain(PT);
  });

  it("a permission code (10, 200-299) only drops that metric", async () => {
    stub({
      "/PAGE/insights?page_follows": () => err(200),
      "/PAGE/insights?page_media_view": () => err(10),
      "/PAGE/insights?page_post_engagements": () => series([["2026-12-08T08:00:00+0000", 40]]),
      "/PAGE_1": () => err(100),
    });
    expect(await facebook.insights(env, account(), tokens, NOW - DAY)).toEqual([{ kind: "account", refId: "a1", day: "2026-12-07", metrics: { engagements: 40 } }]);
  });

  it("a rate limit stops the run and returns what was read", async () => {
    const calls = stub({
      "/PAGE/insights?page_follows": () => series([["2026-12-08T08:00:00+0000", 100]]),
      "/PAGE/insights?page_total_media_view_unique": () => err(80001),
      "/PAGE/insights?page_media_view": () => series([["2026-12-08T08:00:00+0000", 500]]),
    });
    expect(await facebook.insights(env, account(), tokens, NOW - DAY)).toEqual([{ kind: "account", refId: "a1", day: "2026-12-07", metrics: { followers: 100 } }]);
    expect(calls).toHaveLength(2);
  });
});
