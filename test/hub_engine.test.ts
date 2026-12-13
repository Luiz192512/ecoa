import { describe, expect, it } from "vitest";
import { makeD1 } from "./d1shim";

import * as db from "../src/db";
import { homeWindow } from "../src/home";
import { bindAutomation, dmMetrics, topAutomations } from "../src/hub/engine";
import worker from "../src/index";
import type { Env } from "../src/setter";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;

function makeEnv(): Env {
  return {
    DB: makeD1(),
    ANTHROPIC_API_KEY: "test",
    MANYCHAT_API_KEY: "mc",
    INBOUND_SECRET: "s",
    ADMIN_PASSWORD: "pw",
    REVIEW_PASSWORD: "rv",
    AI: {} as Ai,
    SKOOL_LINK: "https://www.skool.com/your-community/about",
    AUTOPILOT: "false",
    REPLY_DELAY_MIN_S: "0",
    REPLY_DELAY_MAX_S: "0",
    TRANSPORT: "meta",
    META_IG_APP_ID: "100000000000001",
    META_APP_SECRET: "appsecret",
    META_VERIFY_TOKEN: "vt",
  };
}
const tile = (html: string, label: string) => html.match(new RegExp(`<div class="lbl">${label}</div><b>([^<]*)</b>`))?.[1];
const row = (html: string, label: string) => html.match(new RegExp(`<div class="fb-l">${label}.*?<b>(\\d+)</b>`, "s"))?.[1];
const pct = (v: number) => `${Math.round(v * 1000) / 10}%`;
const inbound = (env: Env, id: string, text: string, at: number) => db.recordInbound(env.DB, { subscriber_id: id, username: `user${id}`, first_name: null, text, mid: `m${id}-${at}` }, at);

// Same shape as test/home.test.ts: four DMs this week (two opened, two tapped, one replied), one the week before.
async function seed(env: Env, now: number) {
  const D = env.DB;
  await D.prepare(`INSERT INTO triggers (id, source, keyword, name, dm, enabled, created_at) VALUES (5, 'comment', 'GUIDE', 'Free guide', 'here', 1, 1)`).run();
  const send = async (id: number, lead: string, at: number, extra: { seen?: boolean; urls?: string } = {}) => {
    await inbound(env, lead, "GUIDE pls", at - MIN);
    await D.prepare(`INSERT INTO flow_sends (id, trigger_id, subscriber_id, status, node_id, urls, seen_at, created_at) VALUES (?1, 5, ?2, 'sent', 'm0', ?3, ?4, ?5)`)
      .bind(id, lead, extra.urls ?? null, extra.seen ? at + MIN : null, at)
      .run();
  };
  await send(1, "1", now - 2 * HOUR, { seen: true, urls: JSON.stringify({ go: "https://example.com" }) });
  await send(2, "2", now - 3 * HOUR, { seen: true });
  await send(3, "3", now - 4 * HOUR);
  await send(4, "4", now - 5 * HOUR);
  await send(9, "9", now - 9 * DAY);
  await D.prepare(`INSERT INTO flow_taps (send_id, port, created_at) VALUES (1, 'go', ?1), (2, 'nx', ?1)`).bind(now - HOUR).run();
  await D.prepare(`UPDATE flow_sends SET clicked_at = ?1 WHERE id = 1`).bind(now - HOUR).run();
  await inbound(env, "2", "[tapped] Send it", now - HOUR);
  await inbound(env, "3", "thanks this is great", now - HOUR);
}

describe("hub engine: dmMetrics", () => {
  it("is all zeros, no NaN, on an empty database", async () => {
    const m = await dmMetrics(makeD1(), 0, Date.now());
    expect(m).toEqual({ from: 0, to: m.to, messagesIn: 0, people: 0, newContacts: 0, reach: 0, opened: 0, clicked: 0, replyRate: 0, ctr: 0 });
  });

  it("matches the Home page for the same window", async () => {
    const env = makeEnv();
    const now = Date.now();
    await seed(env, now);
    const w = homeWindow("7d", now, 0);
    const m = await dmMetrics(env.DB, w.since, now + 1);
    const req = new Request("https://x/admin/dashboard?range=7d", { headers: { Authorization: `Basic ${btoa("me:pw")}`, Cookie: "tz=0" } });
    const html = await (await worker.fetch(req, env, ctx)).text();

    expect(String(m.messagesIn)).toBe(tile(html, "Mensagens recebidas"));
    expect(String(m.people)).toBe(tile(html, "Quem mandou mensagem"));
    expect(String(m.newContacts)).toBe(tile(html, "Novos contatos"));
    expect(String(m.reach)).toBe(tile(html, "Alcance das automações"));
    expect(pct(m.replyRate)).toBe(tile(html, "Taxa de resposta"));
    expect(pct(m.ctr)).toBe(tile(html, "Taxa de cliques"));
    expect(String(m.opened)).toBe(row(html, "Abriu"));
    expect(String(m.clicked)).toBe(row(html, "Tocou em um botão"));
    // And the absolute numbers, so a shared regression can't hide.
    expect(m).toMatchObject({ messagesIn: 5, people: 4, newContacts: 4, reach: 4, opened: 2, clicked: 2, replyRate: 0.25, ctr: 0.5 });

    // The week before: lead 9 alone.
    expect(await dmMetrics(env.DB, w.prev!, w.since)).toMatchObject({ messagesIn: 1, people: 1, reach: 1, opened: 0, clicked: 0, replyRate: 0, ctr: 0 });
  });
});

describe("hub engine: bindAutomation", () => {
  const draft = (media: string) => JSON.stringify({ trigger: { media_id: media, keyword: "GUIDE" }, nodes: [] });
  const add = (D: D1Database, id: number, media: string | null, deleted: number | null = null) =>
    D.prepare(`INSERT INTO triggers (id, source, keyword, dm, enabled, created_at, media_id, draft, published_at, deleted_at) VALUES (?1, 'comment', 'GUIDE', 'here', 1, 1, ?2, ?3, 1, ?4)`)
      .bind(id, media, media ? draft(media) : null, deleted)
      .run();
  const get = (D: D1Database, id: number) =>
    D.prepare(`SELECT media_id, draft, keyword, enabled, published_at FROM triggers WHERE id = ?1`).bind(id).first<{ media_id: string; draft: string; keyword: string; enabled: number; published_at: number }>();

  it("binds a trigger waiting for the next post, patches its draft and nothing else, and is idempotent", async () => {
    const D = makeD1();
    await add(D, 1, "next");
    await bindAutomation(D, 1, "1789");
    const t = await get(D, 1);
    expect(t).toMatchObject({ media_id: "1789", keyword: "GUIDE", enabled: 1, published_at: 1 });
    expect(JSON.parse(t!.draft)).toEqual({ trigger: { media_id: "1789", keyword: "GUIDE" }, nodes: [] });
    await bindAutomation(D, 1, "1789");
    expect((await get(D, 1))!.media_id).toBe("1789");
  });

  it("leaves a draft that already points elsewhere alone, like lockNextPost", async () => {
    const D = makeD1();
    await add(D, 1, "next");
    await D.prepare(`UPDATE triggers SET draft = ?1 WHERE id = 1`).bind(draft("555")).run();
    await bindAutomation(D, 1, "1789");
    expect(JSON.parse((await get(D, 1))!.draft).trigger.media_id).toBe("555");
  });

  it("throws for a missing, trashed or already bound trigger", async () => {
    const D = makeD1();
    await add(D, 2, "1789");
    await add(D, 3, "next", 5);
    await add(D, 4, null);
    await expect(bindAutomation(D, 99, "1789")).rejects.toThrow(/99 not found/);
    await expect(bindAutomation(D, 3, "1789")).rejects.toThrow(/3 not found or in Trash/);
    await expect(bindAutomation(D, 2, "2000")).rejects.toThrow(/already bound to 1789/);
    await expect(bindAutomation(D, 4, "2000")).rejects.toThrow(/already bound to every post/);
    expect((await get(D, 2))!.media_id).toBe("1789");
  });
});

describe("hub engine: bindAutomation only binds what lockNextPost would", () => {
  it("refuses an automation that is OFF or not a comment trigger", async () => {
    const D = makeD1();
    await D.batch([
      D.prepare(`INSERT INTO triggers (id, source, keyword, dm, enabled, created_at, media_id) VALUES (7, 'comment', 'GUIDE', 'here', 0, 1, 'next')`),
      D.prepare(`INSERT INTO triggers (id, source, keyword, dm, enabled, created_at, media_id) VALUES (8, 'dm', 'GUIDE', 'here', 1, 1, 'next')`),
    ]);
    await expect(bindAutomation(D, 7, "1789")).rejects.toThrow(/not a live comment automation/);
    await expect(bindAutomation(D, 8, "1789")).rejects.toThrow(/not a live comment automation/);
    const { results } = await D.prepare(`SELECT media_id FROM triggers WHERE id IN (7, 8)`).all<{ media_id: string }>();
    expect(results.map((r) => r.media_id)).toEqual(["next", "next"]);
  });
});

describe("topAutomations", () => {
  it("names each automation with the people it sent to in the range", async () => {
    const env = makeEnv(), now = Date.now();
    await seed(env, now);
    const [top] = await topAutomations(env.DB, now - 7 * DAY, now);
    expect(top.name).toBe("Free guide");
    expect(top.people).toBeGreaterThan(0);
    expect(top.tapped).toBeLessThanOrEqual(top.people);
    expect(await topAutomations(env.DB, now + DAY, now + 2 * DAY)).toEqual([]);
  });
});
