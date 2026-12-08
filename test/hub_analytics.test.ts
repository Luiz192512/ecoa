import { describe, expect, it } from "vitest";
import { makeD1 } from "./d1shim";
import { bestTimes, exportCsv, kpis, series, topPosts } from "../src/hub/analytics";

type Day = { followers?: number | null; reach?: number | null; views?: number | null; engagements?: number | null; clicks?: number | null };

async function account(db: D1Database, id: string, name = id, network = "instagram") {
  await db.prepare("INSERT INTO hub_accounts (id, workspace_id, network, external_id, name, created_at, updated_at) VALUES (?, 'default', ?, ?, ?, 0, 0)").bind(id, network, id, name).run();
}
async function day(db: D1Database, acc: string, d: string, v: Day) {
  await db
    .prepare("INSERT INTO hub_account_daily (account_id, day, followers, reach, views, engagements, clicks, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0)")
    .bind(acc, d, v.followers ?? null, v.reach ?? null, v.views ?? null, v.engagements ?? null, v.clicks ?? null)
    .run();
}
async function post(db: D1Database, id: string, acc: string, publishedAt: number | null, status = "published", caption = id) {
  await db.prepare("INSERT OR IGNORE INTO hub_posts (id, workspace_id, created_at, updated_at) VALUES ('p', 'default', 0, 0)").run();
  await db.prepare("INSERT INTO hub_variants (id, post_id, account_id, caption, status, url, published_at) VALUES (?, 'p', ?, ?, ?, ?, ?)").bind(id, acc, caption, status, `https://x/${id}`, publishedAt).run();
}
async function snap(db: D1Database, variant: string, d: string, v: { views?: number; likes?: number | null; comments?: number; shares?: number; saves?: number }) {
  await db
    .prepare("INSERT INTO hub_post_daily (variant_id, day, views, reach, likes, comments, shares, saves, updated_at) VALUES (?, ?, ?, 0, ?, ?, ?, ?, 0)")
    .bind(variant, d, v.views ?? null, v.likes ?? null, v.comments ?? null, v.shares ?? null, v.saves ?? null)
    .run();
}

describe("hub analytics", () => {
  it("kpis: sums, nulls, latest followers per account, engagement rate and the period before", async () => {
    const db = makeD1();
    await account(db, "a");
    await account(db, "b");
    await day(db, "a", "2026-12-01", { followers: 100, reach: 10, engagements: 2 });
    await day(db, "a", "2026-12-02", { followers: null, reach: 20, engagements: 3 }); // latest non-null stays 100
    await day(db, "b", "2026-12-01", { followers: 50, reach: 5 });
    await day(db, "b", "2026-12-02", { followers: 60 });
    await day(db, "a", "2026-11-30", { followers: 90, reach: 7 }); // before period
    await day(db, "a", "2026-11-28", { reach: 1000 }); // before is Nov 29..30: outside both
    const k = await kpis(db, ["a", "b"], "2026-12-01", "2026-12-02");
    expect(k.now).toEqual({ followers: 160, reach: 35, views: null, engagements: 5, clicks: null, posts: 0, engagementRate: 5 / 35 });
    expect(k.before).toEqual({ followers: 90, reach: 7, views: null, engagements: null, clicks: null, posts: 0, engagementRate: 0 });
  });

  it("counts posts by the local day across UTC midnight", async () => {
    const db = makeD1();
    await account(db, "a");
    await post(db, "v1", "a", Date.UTC(2026, 11, 11, 1, 30)); // Dec 10 22:30 in Brasília
    await post(db, "v2", "a", Date.UTC(2026, 11, 11, 3, 30)); // Dec 11 00:30
    await post(db, "v3", "a", Date.UTC(2026, 11, 10, 12), "failed");
    expect((await kpis(db, ["a"], "2026-12-10", "2026-12-10")).now.posts).toBe(1);
    const k = await kpis(db, ["a"], "2026-12-11", "2026-12-11");
    expect([k.now.posts, k.before.posts]).toEqual([1, 1]);
  });

  it("series: one point per day, nulls where nothing was recorded", async () => {
    const db = makeD1();
    await account(db, "a");
    await account(db, "b");
    await day(db, "a", "2026-12-01", { reach: 1, followers: 10 });
    await day(db, "b", "2026-12-01", { reach: 2, followers: 20 });
    await day(db, "a", "2026-12-03", { views: 9 });
    expect(await series(db, ["a", "b"], "2026-12-01", "2026-12-03")).toEqual([
      { day: "2026-12-01", reach: 3, views: null, followers: 30 },
      { day: "2026-12-02", reach: null, views: null, followers: null },
      { day: "2026-12-03", reach: null, views: 9, followers: null },
    ]);
  });

  it("topPosts uses each variant's latest snapshot, ordered by engagements then views", async () => {
    const db = makeD1();
    await account(db, "a", "@loja", "facebook");
    const t = Date.UTC(2026, 11, 5, 15);
    await post(db, "v1", "a", t);
    await post(db, "v2", "a", t + 1);
    await post(db, "v3", "a", t + 2);
    await snap(db, "v1", "2026-12-05", { likes: 100 });
    await snap(db, "v1", "2026-12-06", { likes: 1, comments: 1 }); // latest wins: 2
    await snap(db, "v2", "2026-12-06", { likes: null, shares: 1, saves: 1, views: 5 });
    await snap(db, "v3", "2026-12-06", { likes: 3, views: 1 });
    const top = await topPosts(db, ["a"], "2026-12-01", "2026-12-07", 10);
    expect(top.map((p) => [p.variantId, p.engagements])).toEqual([["v3", 3], ["v2", 2], ["v1", 2]]);
    expect(top[0]).toMatchObject({ postId: "p", accountId: "a", network: "facebook", caption: "v3", url: "https://x/v3", publishedAt: t + 2 });
    expect(await topPosts(db, ["a"], "2026-12-01", "2026-12-07", 1)).toHaveLength(1);
  });

  it("bestTimes averages engagements per local weekday and hour", async () => {
    const db = makeD1();
    await account(db, "a");
    await post(db, "v1", "a", Date.UTC(2026, 11, 11, 1, 10)); // Thursday Dec 10, 22h local
    await post(db, "v2", "a", Date.UTC(2026, 11, 11, 1, 50));
    await post(db, "v3", "a", Date.UTC(2026, 11, 11, 1, 55)); // no snapshot: left out
    await snap(db, "v1", "2026-12-11", { likes: 4 });
    await snap(db, "v2", "2026-12-11", { likes: 2 });
    const grid = await bestTimes(db, ["a"], "2026-12-01", "2026-12-31");
    expect(grid).toHaveLength(7);
    expect(grid.every((r) => r.length === 24)).toBe(true);
    expect(grid[3][22]).toBe(3);
    expect(grid.flat().filter((v) => v != null)).toHaveLength(1);
  });

  it("exportCsv: BOM, CRLF, ';' separator, RFC 4180 quoting, accents and formula cells neutralized", async () => {
    const db = makeD1();
    await account(db, "a", 'Café; "o melhor"');
    await account(db, "b", "Ação", "linkedin");
    await account(db, "c", "=HYPERLINK(1)");
    await day(db, "a", "2026-12-01", { followers: 10, reach: 5, views: 7, engagements: 1, clicks: 0 });
    await day(db, "b", "2026-12-01", { followers: 3 });
    await day(db, "c", "2026-12-01", { followers: 1 });
    const csv = await exportCsv(db, ["a", "b", "c"], "2026-12-01", "2026-12-01");
    expect(csv).toBe(
      "﻿data;conta;rede;seguidores;alcance;visualizacoes;engajamento;cliques\r\n" +
        "2026-12-01;'=HYPERLINK(1);instagram;1;;;;\r\n" +
        "2026-12-01;Ação;linkedin;3;;;;\r\n" +
        '2026-12-01;"Café; ""o melhor""";instagram;10;5;7;1;0\r\n',
    );
  });

  it("empty account list gives neutral results", async () => {
    const db = makeD1();
    const k = await kpis(db, [], "2026-12-01", "2026-12-02");
    expect(k.now).toEqual({ followers: null, reach: null, views: null, engagements: null, clicks: null, posts: 0, engagementRate: null });
    expect(await topPosts(db, [], "2026-12-01", "2026-12-02", 5)).toEqual([]);
    expect((await bestTimes(db, [], "2026-12-01", "2026-12-02")).flat().every((v) => v === null)).toBe(true);
    expect(await exportCsv(db, [], "2026-12-01", "2026-12-02")).toBe("﻿data;conta;rede;seguidores;alcance;visualizacoes;engajamento;cliques\r\n");
  });

  it("merges more than 90 account ids across chunks", async () => {
    const db = makeD1();
    const ids = Array.from({ length: 200 }, (_, i) => `acc${i}`);
    for (const id of ids) {
      await account(db, id);
      await day(db, id, "2026-12-01", { followers: 1, reach: 2 });
      await post(db, `v${id}`, id, Date.UTC(2026, 11, 1, 15));
    }
    const k = await kpis(db, ids, "2026-12-01", "2026-12-01");
    expect([k.now.followers, k.now.reach, k.now.posts]).toEqual([200, 400, 200]);
    expect((await series(db, ids, "2026-12-01", "2026-12-01"))[0].reach).toBe(400);
    expect((await topPosts(db, ids, "2026-12-01", "2026-12-01", 500)).length).toBe(200);
    expect((await exportCsv(db, ids, "2026-12-01", "2026-12-01")).split("\r\n")).toHaveLength(202);
  });
});
