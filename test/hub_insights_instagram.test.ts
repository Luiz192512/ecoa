import { afterEach, describe, expect, it, vi } from "vitest";
import { makeD1 } from "./d1shim";
import { instagramInsights, localDay } from "../src/hub/net/instagram";
import type { HubEnv, SocialAccount, TokenSet } from "../src/hub/types";

const DAY = 86_400_000;
// 01:30 UTC on Dec 8 is still Dec 7, 22:30 in Sao Paulo.
const NOW = Date.UTC(2026, 11, 8, 1, 30);
const account: SocialAccount = { id: "acc1", workspaceId: "default", network: "instagram", externalId: "1784", name: "@loja", avatarUrl: null, status: "ok", scopes: [], tokenExpiresAt: null, dmEngine: false };
const IG: TokenSet = { access: "IGtok", expiresAt: null };
const FB: TokenSet = { access: "EAAtok", expiresAt: null };

type Handler = (u: URL) => { status?: number; body: unknown } | undefined;
const calls: URL[] = [];
function mock(h: Handler) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const u = new URL(url);
      calls.push(u);
      const r = h(u) ?? { body: { data: [] } };
      return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
    }),
  );
}
afterEach(() => {
  vi.unstubAllGlobals();
  calls.length = 0;
});
const tv = (name: string, value: number) => ({ name, period: "day", total_value: { value } });
const accountData = (u: URL) => ({ body: { data: u.searchParams.get("metric")!.split(",").map((m, i) => tv(m, Number(u.searchParams.get("since")) % 1000 + i)) } });

async function envWithVariants() {
  const DB = makeD1();
  await DB.prepare("INSERT INTO hub_accounts (id, workspace_id, network, external_id, name, status, created_at, updated_at) VALUES ('acc1','default','instagram','1784','@loja','ok',0,0), ('acc2','default','instagram','99','@outra','ok',0,0)").run();
  await DB.prepare("INSERT INTO hub_posts (id, workspace_id, created_at, updated_at) VALUES ('p1','default',0,0)").run();
  const v = (id: string, acc: string, status: string, ext: string | null, at: number, options = "{}") =>
    DB.prepare("INSERT INTO hub_variants (id, post_id, account_id, status, external_id, published_at, options) VALUES (?, 'p1', ?, ?, ?, ?, ?)").bind(id, acc, status, ext, at, options).run();
  await v("v-feed", "acc1", "published", "m1", NOW - 2 * DAY);
  await v("v-story", "acc1", "published", "m2", NOW - DAY, '{"kind":"story"}');
  await v("v-draft", "acc1", "scheduled", null, NOW);
  await v("v-other", "acc2", "published", "m3", NOW - DAY);
  await v("v-old", "acc1", "published", "m4", NOW - 40 * DAY);
  return { DB } as unknown as HubEnv;
}

describe("instagram insights", () => {
  it("buckets days in Sao Paulo time and reads followers for today only (Instagram Login)", async () => {
    mock((u) => (u.pathname.endsWith("/insights") ? accountData(u) : u.pathname === "/v26.0/me" ? { body: { followers_count: 1200 } } : undefined));
    const env = { DB: makeD1() } as unknown as HubEnv;
    const rows = await instagramInsights(env, account, IG, NOW - DAY, NOW);
    expect(localDay(NOW)).toBe("2026-12-07");
    expect(rows.map((r) => r.day)).toEqual(["2026-12-06", "2026-12-07"]);
    expect(calls.every((u) => u.host === "graph.instagram.com")).toBe(true);
    const first = calls.find((u) => u.pathname === "/v26.0/me/insights")!;
    expect(first.searchParams.get("metric")).toBe("reach,views,total_interactions,profile_links_taps");
    expect(first.searchParams.get("metric_type")).toBe("total_value");
    expect(Number(first.searchParams.get("since")) * 1000).toBe(Date.UTC(2026, 11, 6, 3)); // local midnight
    expect(rows[0].metrics.followers).toBeUndefined();
    expect(rows[1].metrics).toMatchObject({ followers: 1200, reach: expect.any(Number), views: expect.any(Number), engagements: expect.any(Number), clicks: expect.any(Number) });
    // the last day ends now, not at tomorrow's midnight
    const last = calls.filter((u) => u.pathname.endsWith("/insights")).at(-1)!;
    expect(Number(last.searchParams.get("until"))).toBe(Math.floor(NOW / 1000));
  });

  it("uses graph.facebook.com and the account's Instagram id with a Facebook token", async () => {
    mock((u) => (u.pathname.endsWith("/insights") ? accountData(u) : { body: { followers_count: 5 } }));
    const rows = await instagramInsights({ DB: makeD1() } as unknown as HubEnv, account, FB, NOW, NOW);
    expect(calls.every((u) => u.host === "graph.facebook.com")).toBe(true);
    expect(calls.map((u) => u.pathname)).toEqual(["/v26.0/1784/insights", "/v26.0/1784"]);
    expect(rows).toHaveLength(1);
    expect(rows[0].metrics.followers).toBe(5);
  });

  it("post rows only for this account's published variants in the window, story metrics apart", async () => {
    const env = await envWithVariants();
    mock((u) => {
      if (u.pathname === "/v26.0/m1/insights") return { body: { data: ["views", "reach", "likes", "comments", "shares", "saved"].map((m, i) => ({ name: m, values: [{ value: 10 + i }] })) } };
      if (u.pathname === "/v26.0/m2/insights") return { body: { data: [tv("views", 7), tv("reach", 6), tv("shares", 1)] } };
      return undefined;
    });
    const rows = (await instagramInsights(env, account, IG, NOW, NOW)).filter((r) => r.kind === "post");
    expect(rows).toEqual([
      { kind: "post", refId: "v-feed", day: "2026-12-07", metrics: { views: 10, reach: 11, likes: 12, comments: 13, shares: 14, saves: 15 } },
      { kind: "post", refId: "v-story", day: "2026-12-07", metrics: { views: 7, reach: 6, shares: 1 } },
    ]);
    expect(calls.find((u) => u.pathname === "/v26.0/m2/insights")!.searchParams.get("metric")).toBe("views,reach,shares");
    expect(calls.some((u) => /m3|m4/.test(u.pathname))).toBe(false);
  });

  it("a refused metric does not lose the others, a failing post does not lose the rest", async () => {
    const env = await envWithVariants();
    mock((u) => {
      const metric = u.searchParams.get("metric") ?? "";
      if (u.pathname === "/v26.0/m1/insights") return { status: 400, body: { error: { code: 100, message: "token IGtok bad" } } };
      if (u.pathname.endsWith("/insights") && metric.includes(",")) return { status: 400, body: { error: { code: 100 } } };
      if (metric === "profile_links_taps") return { status: 400, body: { error: { code: 100 } } };
      if (u.pathname === "/v26.0/me/insights") return { body: { data: [tv(metric, 3)] } };
      if (u.pathname === "/v26.0/m2/insights") return { body: { data: [tv(metric, 2)] } };
      return { status: 500, body: {} }; // followers lookup fails
    });
    const rows = await instagramInsights(env, account, IG, NOW, NOW);
    expect(rows).toEqual([
      { kind: "account", refId: "acc1", day: "2026-12-07", metrics: { reach: 3, views: 3, engagements: 3 } },
      { kind: "post", refId: "v-story", day: "2026-12-07", metrics: { views: 2, reach: 2, shares: 2 } },
    ]);
  });

  it("an expired token throws auth: without the token in the message", async () => {
    mock(() => ({ status: 400, body: { error: { code: 190, message: "Invalid token IGtok" } } }));
    const err = await instagramInsights({ DB: makeD1() } as unknown as HubEnv, account, IG, NOW, NOW).catch((e: Error) => e);
    expect((err as Error).message).toMatch(/^auth:/);
    expect((err as Error).message).not.toContain("IGtok");
  });

  it("a rate limit stops further calls and keeps what was read", async () => {
    let n = 0;
    mock((u) => (n++ === 0 ? accountData(u) : { status: 400, body: { error: { code: 4 } } }));
    const rows = await instagramInsights({ DB: makeD1() } as unknown as HubEnv, account, IG, NOW - 5 * DAY, NOW);
    expect(rows).toHaveLength(1);
    expect(calls).toHaveLength(2);
  });
});
