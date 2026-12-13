import { describe, expect, it } from "vitest";
import { makeD1 } from "./d1shim";
import * as db from "../src/db";
import worker from "../src/index";
import type { Env } from "../src/setter";

const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;
const env = (over: Partial<Env> = {}) =>
  ({ DB: makeD1(), ADMIN_PASSWORD: "pw", REVIEW_PASSWORD: "rv", AUTOPILOT: "true", TRANSPORT: "meta", SKOOL_LINK: "https://x", ...over }) as Env;

async function get(e: Env, path: string, pw = "pw", headers: Record<string, string> = {}): Promise<string> {
  const req = new Request(`https://x${path}`, { headers: { Authorization: `Basic ${btoa(`owner:${pw}`)}`, ...headers } });
  return (await worker.fetch(req, e, ctx)).text();
}
const inbound = (e: Env, id: string, username: string, text: string, at = Date.now()) =>
  db.recordInbound(e.DB, { subscriber_id: id, username, first_name: null, text }, at);
const bot = (e: Env, id: string, text: string, at = Date.now()) =>
  e.DB.prepare(`INSERT INTO messages (subscriber_id, role, text, created_at) VALUES (?1, 'bot', ?2, ?3)`).bind(id, text, at).run();
const listed = async (e: Env, path: string, pw = "pw") => [...(await get(e, path, pw)).matchAll(/<b>(@[a-z]+)<\/b>/g)].map((m) => m[1]).sort();

describe("Não lidas", () => {
  it("lists threads with an unseen message; only the owner opening one marks it read", async () => {
    const e = env();
    await inbound(e, "1", "ana", "oi");
    await inbound(e, "2", "bia", "SETTERTEST oi");
    await inbound(e, "3", "caio", "oi");
    await bot(e, "3", "opa");
    expect(await listed(e, "/admin/inbox?tab=unread")).toEqual(["@ana", "@bia"]);

    await get(e, "/admin/inbox/1", "pw", { "X-Inbox": "peek" }); // a hover
    await get(e, "/admin/inbox/2", "rv"); // the reviewer changes nothing
    expect(await listed(e, "/admin/inbox?tab=unread")).toEqual(["@ana", "@bia"]);
    expect(await listed(e, "/admin/inbox?tab=unread", "rv")).toEqual(["@bia"]);

    expect(await get(e, "/admin/inbox/1?tab=unread")).toContain('class="conv on"'); // still listed while open
    expect(await listed(e, "/admin/inbox?tab=unread")).toEqual(["@bia"]);

    await inbound(e, "1", "ana", "tá aí?", Date.now() + 1000);
    expect(await listed(e, "/admin/inbox?tab=unread")).toEqual(["@ana", "@bia"]);
    expect(await get(e, "/admin/inbox")).toContain('<span class="sr">Não lida</span>');
  });
});

describe("Precisam de você", () => {
  const seed = async (e: Env) => {
    for (const [id, name] of [["1", "ativa"], ["2", "pausada"], ["3", "sinalizada"], ["4", "amiga"], ["5", "respondida"], ["6", "solo"]]) await inbound(e, id, name, "oi");
    await db.setLeadStatus(e.DB, "2", "paused", "handoff");
    await db.setLeadStatus(e.DB, "3", "flagged");
    await e.DB.prepare(`INSERT INTO lead_tags (subscriber_id, tag, created_at) VALUES ('4', 'friend', 1)`).run();
    await db.setLeadStatus(e.DB, "5", "paused");
    await bot(e, "5", "resolvido");
    await e.DB.prepare(`UPDATE leads SET ai_on = 1 WHERE subscriber_id = '6'`).run();
  };
  it("AI on: only what it won't answer", async () => {
    const e = env();
    await seed(e);
    expect(await listed(e, "/admin/inbox?tab=you")).toEqual(["@amiga", "@pausada", "@sinalizada"]);
  });
  it("AI off: everyone unanswered, except where it's on for the thread", async () => {
    const e = env({ AUTOPILOT: "false" });
    await seed(e);
    expect(await listed(e, "/admin/inbox?tab=you")).toEqual(["@amiga", "@ativa", "@pausada", "@sinalizada"]);
    expect(await listed(e, "/admin/inbox?tab=you&status=flagged")).toEqual(["@sinalizada"]); // filters combine
    expect(await listed(e, "/admin/inbox?tab=you", "rv")).toEqual([]);
  });
});

describe("Pausar IA", () => {
  it("keeps the old switch's four actions", async () => {
    const on = env();
    await inbound(on, "1", "ana", "oi");
    expect(await get(on, "/admin/inbox/1")).toMatch(/formaction="\/admin\/inbox\/1\/pause"[^>]*>Pausar IA</);
    await db.setLeadStatus(on.DB, "1", "paused");
    expect(await get(on, "/admin/inbox/1")).toMatch(/formaction="\/admin\/inbox\/1\/resume"[^>]*>Retomar IA</);
    const off = env({ AUTOPILOT: "false" });
    await inbound(off, "1", "ana", "oi");
    expect(await get(off, "/admin/inbox/1")).toMatch(/formaction="\/admin\/inbox\/1\/ai"[^>]*>Ligar IA aqui</);
    await off.DB.prepare(`UPDATE leads SET ai_on = 1`).run();
    expect(await get(off, "/admin/inbox/1")).toMatch(/formaction="\/admin\/inbox\/1\/ai"[^>]*>Pausar IA</);
  });
});

describe("origin of a conversation", () => {
  const T = 1_800_000_000_000;
  const trigger = (e: Env, source: string, keyword: string, name: string) =>
    e.DB.prepare(`INSERT INTO triggers (id, source, keyword, name, dm, created_at) VALUES (7, ?1, ?2, ?3, 'x', 1)`).bind(source, keyword, name).run();

  it("a comment: notice, Origem, Post (the caption Ecoa published) and Primeira mensagem", async () => {
    const e = env();
    await trigger(e, "comment", "QUERO, CUPOM", "Cupom QUERO");
    await e.DB.prepare(`INSERT INTO comments (comment_id, subscriber_id, media_id, text, trigger_id, status, created_at) VALUES ('c1', '1', 'm9', 'quero!', 7, 'sent', ?1)`).bind(T).run();
    await e.DB.prepare(`INSERT INTO hub_workspaces (id, name, color, created_at) VALUES ('w', 'W', '#000000', 1) ON CONFLICT DO NOTHING`).run();
    await e.DB.prepare(`INSERT INTO hub_accounts (id, workspace_id, network, external_id, name, status, scopes, created_at, updated_at) VALUES ('a', 'w', 'instagram', 'x', '@x', 'ok', '[]', 1, 1)`).run();
    await e.DB.prepare(`INSERT INTO hub_posts (id, workspace_id, status, created_at, updated_at) VALUES ('p', 'w', 'published', 1, 1)`).run();
    await e.DB.prepare(`INSERT INTO hub_variants (id, post_id, account_id, caption, external_id) VALUES ('v', 'p', 'a', 'Bom dia <com> café\n#cafe', 'm9')`).run();
    await inbound(e, "1", "julia", "[commented on your post] quero!", T + 5000);

    const html = await get(e, "/admin/inbox/1");
    expect(html).toContain('<p class="origin">Comentou &#34;quero!&#34; em &#34;Bom dia &#60;com&#62; café&#34;. A automação Cupom QUERO abriu esta conversa.</p>');
    expect(html).toContain("<span>Origem</span><span>Comentário QUERO</span>");
    expect(html).toContain("<span>Post</span><span>Bom dia &#60;com&#62; café</span>");
    expect(html).toContain(`<span>Primeira mensagem</span><span><time data-t="${T + 5000}"></time></span>`);
    expect(html).toContain("@julia, via comentário QUERO</small>");
  });

  it("a comment after the thread had started is not its origin", async () => {
    const e = env();
    await trigger(e, "comment", "QUERO", "Cupom");
    await inbound(e, "1", "ana", "oi", T);
    await e.DB.prepare(`INSERT INTO comments (comment_id, subscriber_id, text, trigger_id, status, created_at) VALUES ('c1', '1', 'quero', 7, 'sent', ?1)`).bind(T + 1000).run();
    const html = await get(e, "/admin/inbox/1");
    expect(html).toContain("<span>Origem</span><span>Mensagem direta</span>");
    expect(html).not.toContain('class="origin"');
    expect(html).not.toContain("<span>Post</span>");
  });

  it("a DM keyword and a story reply", async () => {
    const e = env();
    await trigger(e, "dm", "PRECO", "Preço");
    await inbound(e, "1", "ana", "preco", T);
    await e.DB.prepare(`INSERT INTO flow_starts (trigger_id, subscriber_id, status, created_at) VALUES (7, '1', 'sent', ?1)`).bind(T + 2000).run();
    expect(await get(e, "/admin/inbox/1")).toContain("Mandou &#34;preco&#34; por DM. A automação Preço abriu esta conversa.");
    await inbound(e, "2", "bia", "[replying to your story] amei", T);
    const story = await get(e, "/admin/inbox/2");
    expect(story).toContain("<span>Origem</span><span>Resposta a story</span>");
    expect(story).toContain('<p class="origin">Respondeu ao seu story.</p>');
  });
});
