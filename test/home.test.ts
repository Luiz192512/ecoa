import { describe, expect, it } from "vitest";
import { makeD1 } from "./d1shim";

import { lineChart, niceStep } from "../src/charts";
import * as db from "../src/db";
import { homeWindow } from "../src/home";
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
const as = (pw: string, path: string, cookie = "") => new Request(`https://x${path}`, { headers: { Authorization: `Basic ${btoa(`me:${pw}`)}`, ...(cookie ? { Cookie: cookie } : {}) } });
const get = async (env: Env, path: string, pw = "pw", cookie = "") => (await worker.fetch(as(pw, path, cookie), env, ctx)).text();
// A tile's number and the line under it.
const tile = (html: string, label: string) => {
  const m = html.match(new RegExp(`<div class="lbl">${label}</div><b>([^<]*)</b><small[^>]*>(.*?)</small>`, "s"));
  return m ? [m[1], m[2].replace(/<svg.*?<\/svg>/s, "")] : null;
};
const inbound = (env: Env, id: string, text: string, at: number) => db.recordInbound(env.DB, { subscriber_id: id, username: `user${id}`, first_name: null, text, mid: `m${id}-${at}` }, at);

// Automation 5 (a comment keyword) DMs four people this week, one last week. This week: two opened, two tapped (one of
// them a link), one replied; a tap isn't a reply. Last week's person did nothing.
async function seed(env: Env, now: number) {
  const D = env.DB;
  await D.prepare(`INSERT INTO triggers (id, source, keyword, name, dm, enabled, created_at) VALUES (5, 'comment', 'GUIDE', 'Free guide', 'here', 1, 1)`).run();
  const send = async (id: number, lead: string, at: number, extra: { seen?: boolean; urls?: string } = {}) => {
    await inbound(env, lead, "GUIDE pls", at - MIN);
    await D.prepare(`INSERT INTO flow_starts (trigger_id, subscriber_id, status, created_at) VALUES (5, ?1, 'sent', ?2)`).bind(lead, at).run();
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
  await inbound(env, "2", "[tapped] Send it", now - HOUR); // the tap lands as a lead message: not a reply, not a message
  await inbound(env, "3", "thanks this is great", now - HOUR);
}

describe("home", () => {
  it("counts messages, people and what they did with the automation DMs, against the week before", async () => {
    const env = makeEnv();
    const now = Date.now();
    await seed(env, now);
    const html = await get(env, "/admin/dashboard");
    expect(tile(html, "Mensagens recebidas")).toEqual(["5", "+400%"]); // 4 comments-turned-DMs + 1 reply; the tap isn't one
    expect(tile(html, "Quem mandou mensagem")).toEqual(["4", "+300%"]);
    expect(tile(html, "Alcance das automações")).toEqual(["4", "+300%"]);
    expect(tile(html, "Taxa de resposta")).toEqual(["25%", "+25 p.p."]);
    expect(tile(html, "Taxa de cliques")).toEqual(["50%", "+50 p.p."]);
    // The funnel: share of the four who got a DM.
    const row = (label: string) => html.match(new RegExp(`<div class="fb-l">${label}.*?<b>(\\d+)</b>([^<]*)`, "s"))?.slice(1);
    expect(row("Recebeu DM de automação")).toEqual(["4", "100%"]);
    expect(row("Abriu")).toEqual(["2", "50%"]);
    expect(row("Tocou em um botão")).toEqual(["2", "50%"]);
    expect(row("Abriu um botão de link")).toEqual(["1", "100%"]); // of the one person whose DM had a link button
    expect(html).toContain("de 1 que receberam um");
    expect(html).not.toContain("Aberturas de link não aparecem");
    expect(row("Respondeu")).toEqual(["1", "25%"]);
    // Ranked automations and what started them.
    expect(html).toMatch(/<a class="nm" href="\/admin\/flows\/5">Free guide<\/a><small>Palavra-chave em comentário · GUIDE · NO AR<\/small><\/td>\s*<td class="r">4<\/td><td class="r wide">50%<\/td><td class="r wide">2<\/td><td class="r">50%<\/td>/);
    expect(row("Palavra-chave em comentário")).toEqual(["4", "100%"]);
    expect(html).toContain("<b>5</b> contatos");
    expect(html).toContain("As setas comparam com os 7 dias anteriores");
    expect(html).toContain("<b>1</b> automações no ar");
    expect(html).not.toMatch(/pela IA|Passagens|Skool/); // the setter has its own page

    const all = await get(env, "/admin/dashboard?range=all");
    expect(tile(all, "Alcance das automações")).toEqual(["5", "Todo o período"]);
    expect(tile(all, "Taxa de resposta")).toEqual(["20%", "Todo o período"]);
  });

  it("the reviewer sees test threads only, and an empty account reads as empty, not broken", async () => {
    const env = makeEnv();
    const now = Date.now();
    await seed(env, now);
    await inbound(env, "77", "SETTERTEST hello", now - MIN);
    const rv = await get(env, "/admin/dashboard", "rv");
    expect(tile(rv, "Quem mandou mensagem")?.[0]).toBe("1");
    expect(tile(rv, "Alcance das automações")?.[0]).toBe("0");
    expect(tile(rv, "Taxa de resposta")?.[0]).toBe("-");
    expect(rv).toContain("Nenhuma DM de automação saiu no período.");
    // Links typed into the text can't be counted: say so instead of showing a zero.
    await env.DB.prepare(`UPDATE flow_sends SET urls = NULL`).run();
    const typed = await get(env, "/admin/dashboard");
    expect(typed).toContain("Aberturas de link não aparecem");
    expect(typed).not.toContain("Abriu um botão de link");
    expect(rv).not.toContain("Problemas de entrega");

    const empty = await get(makeEnv(), "/admin/dashboard");
    expect(tile(empty, "Mensagens recebidas")).toEqual(["0", "Sem mudança"]);
    expect(empty).toContain("Nenhuma mensagem no período ainda.");
    expect(empty).toContain("Nada rodou no período.");
  });

  it("days are the viewer's days: the tz cookie moves the buckets", () => {
    const now = Date.UTC(2026, 10, 24, 3); // 03:00 UTC = still Nov 23 in Chicago (UTC-6)
    const utc = homeWindow("7d", now, 0);
    const chi = homeWindow("7d", now, 360);
    expect(new Date(utc.since).toISOString()).toBe("2026-11-18T00:00:00.000Z");
    expect(new Date(chi.since).toISOString()).toBe("2026-11-17T06:00:00.000Z"); // local midnight, six days before "today"
    expect(chi.prev).toBe(chi.since - 7 * DAY);
    expect(homeWindow("all", now, 360)).toMatchObject({ since: 0, prev: null, days: null });
  });
});

describe("charts", () => {
  it("gridlines land on round numbers", () => {
    expect([0, 3, 4, 7, 19, 40, 95, 101, 1234].map((v) => niceStep(v))).toEqual([1, 1, 1, 2, 5, 10, 25, 50, 500]);
  });

  it("leaves a gap for a day with no data, and dashes the dashed series", () => {
    const svg = lineChart([{ name: "a", color: "red", values: [4, null, 4, 4], dashed: true }], ["1", "2", "3", "4"], { label: "x", empty: "no" });
    expect(svg.match(/<polyline/g)).toHaveLength(2);
    expect(svg).toContain('points="0,0 0,0"'); // the lone day before the gap is a dot
    expect(svg).toContain('stroke-dasharray="5 4"');
  });

  it("draws every series, labels the axes, and says so when there's nothing", () => {
    const svg = lineChart(
      [
        { name: "Received", color: "var(--pri)", values: [0, 8, 4], fill: true },
        { name: "Sent <b>", color: "#777", values: [2, 2, 2] },
      ],
      ["Nov 22", "Nov 23", "Nov 24"],
      { label: "Messages per day", empty: "Nothing yet" },
    );
    expect(svg.match(/<polyline/g)).toHaveLength(2);
    expect(svg).toContain('points="0,100 500,0 1000,50"'); // 8 is the top gridline
    expect(svg).toContain("<span>8</span><span>6</span><span>4</span><span>2</span><span>0</span>");
    expect(svg).toContain("<span>Nov 22</span><span>Nov 23</span><span>Nov 24</span>");
    expect(svg).toContain("Sent &#60;b&#62;"); // names are data
    const none = lineChart([{ name: "Received", color: "red", values: [0, 0] }], ["a", "b"], { label: "x", empty: "Nothing yet" });
    expect(none).toContain('<div class="lc-none">Nothing yet</div>');
    expect(none).not.toContain("<polyline");
  });
});

describe("the shell and its other pages", () => {
  it("the sidebar is Início, DMs, Contatos, Automações, IA, Caixa de entrada, Criar post, Calendário, Analytics, Marcas, Contas, Configurações, then the collapse button, Meu perfil and the light / dark toggle", async () => {
    const env = makeEnv();
    const html = await get(env, "/admin/contacts");
    expect([...html.matchAll(/<a class="nv[^"]*" href="([^"]+)" title="([^"]+)"/g)].map((m) => `${m[2]} ${m[1]}`)).toEqual([
      "Início /admin/hub",
      "DMs /admin/dashboard",
      "Contatos /admin/contacts",
      "Automações /admin/automations",
      "IA /admin/ai",
      "Caixa de entrada /admin/inbox",
      "Criar post /admin/hub/compose",
      "Calendário /admin/hub/calendar",
      "Analytics /admin/hub/analytics",
      "Marcas /admin/hub/workspaces",
      "Contas /admin/hub/accounts",
      "Configurações /admin/settings",
      "Meu perfil /admin/profile",
    ]);
    // The last thing in the sidebar is the light / dark toggle; Help is reached from My Profile.
    expect(html.indexOf('onclick="flipTheme()"')).toBeGreaterThan(html.indexOf('title="Meu perfil"'));
    expect(html).toMatch(/<button type="button" class="nv" onclick="flipTheme\(\)"[^>]*>.*Modo escuro.*Modo claro.*<\/button><\/div><\/aside>/s);
    expect(html).not.toContain('title="Ajuda"');
    expect(html).toContain('<a class="nv on" href="/admin/contacts" title="Contatos" aria-current="page">');
    expect(html.indexOf('aria-label="Recolher navegação"')).toBeGreaterThan(html.indexOf('title="Configurações"'));
    expect(html.indexOf('aria-label="Recolher navegação"')).toBeLessThan(html.indexOf('title="Meu perfil"'));
    expect(html).toContain("<h1>Contatos</h1>");
    // The connected account, once Instagram has told us who it is (cached, so pages don't wait on Instagram).
    await db.setSetting(env.DB, "ig_profile", JSON.stringify({ username: "yourhandle", name: "Sam <Lee>", pic: null, at: Date.now() }));
    const named = await get(env, "/admin/help");
    expect(named).toContain("Sam &#60;Lee&#62;<small>@yourhandle</small>");
    expect(named).toContain("Por que uma DM não foi enviada?");
    const profile = await get(env, "/admin/profile");
    expect(profile).toContain('href="/logout"');
    expect(profile).toContain('href="/admin/help"');
    expect(profile).toContain('data-theme-btn="dark"');
    expect(await get(env, "/admin/profile", "rv")).not.toContain("/auth/start");
  });

  it("contacts: newest activity first, searchable, filtered by tag, test threads only for the reviewer", async () => {
    const env = makeEnv();
    const now = Date.now();
    await db.recordInbound(env.DB, { subscriber_id: "1", username: "alpha", first_name: "Alpha One", text: "hi", mid: "a" }, now - 3 * HOUR);
    await db.recordInbound(env.DB, { subscriber_id: "2", username: "beta_two", first_name: null, text: "yo", mid: "b" }, now - HOUR);
    await db.recordInbound(env.DB, { subscriber_id: "3", username: "gamma", first_name: null, text: "SETTERTEST", mid: "c" }, now - 2 * HOUR);
    await env.DB.prepare(`INSERT INTO lead_tags (subscriber_id, tag, created_at) VALUES ('1', 'buyer', 1), ('1', 'hot', 1), ('3', 'buyer', 1)`).run();
    await env.DB.prepare(`INSERT INTO leads (subscriber_id, members, created_at) VALUES ('g:9', '[]', 1)`).run(); // a group chat isn't a contact
    const names = (html: string) => [...html.matchAll(/<a class="ct-row" href="\/admin\/inbox\/(\w+)"/g)].map((m) => m[1]);
    const all = await get(env, "/admin/contacts");
    expect(names(all)).toEqual(["2", "3", "1"]);
    expect(all).toContain("3 contatos");
    expect(all).toContain("<b>Alpha One</b><small>@alpha</small>");
    expect(all).toMatch(/<span>buyer<\/span><span>2<\/span>/);
    expect(names(await get(env, "/admin/contacts?tag=buyer"))).toEqual(["3", "1"]);
    expect(names(await get(env, "/admin/contacts?q=%40beta_"))).toEqual(["2"]); // _ is a literal, not a wildcard
    expect(names(await get(env, "/admin/contacts?q=one"))).toEqual(["1"]);
    expect(await get(env, "/admin/contacts?q=zzz")).toContain("Ninguém encontrado");
    expect(names(await get(env, "/admin/contacts", "rv"))).toEqual(["3"]);
  });

  it("each settings form saves its own section and leaves the other alone", async () => {
    const env = makeEnv();
    const post = (form: Record<string, string>) =>
      worker.fetch(new Request("https://x/admin/settings", { method: "POST", body: new URLSearchParams(form), headers: { Authorization: `Basic ${btoa("me:pw")}` } }), env, ctx);
    const { getConfig } = await import("../src/settings");
    await post({ autopilot: "true", skool_link: "https://example.com/a", track_links: "true", pause_on_manual_reply: "true", auto_resume_hours: "4", reply_delay_min_s: "1", reply_delay_max_s: "2" });
    const ai = await post({ section: "ai", auto_resume_hours: "9", reply_delay_min_s: "3", reply_delay_max_s: "5" });
    expect(ai.headers.get("Location")).toBe("https://x/admin/ai?saved=1");
    expect(await getConfig(env)).toEqual({ autopilot: true, skool_link: "https://example.com/a", track_links: true, pause_on_manual_reply: false, auto_resume_hours: 9, reply_delay_min_s: 3, reply_delay_max_s: 5 });
    const general = await post({ section: "general", skool_link: "https://example.com/b" });
    expect(general.headers.get("Location")).toBe("https://x/admin/settings?saved=1");
    expect(await getConfig(env)).toEqual({ autopilot: true, skool_link: "https://example.com/b", track_links: false, pause_on_manual_reply: false, auto_resume_hours: 9, reply_delay_min_s: 3, reply_delay_max_s: 5 });
  });
});
