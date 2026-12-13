// Every console page, through the real router and real SQL, with a bit of data in each table it reads.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { makeD1 } from "./d1shim";
import worker from "../src/index";
import type { Env } from "../src/setter";

const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;
const DASH = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const env = { DB: makeD1(), ADMIN_PASSWORD: "pw", REVIEW_PASSWORD: "rv", SKOOL_LINK: "https://example.com/c", AUTOPILOT: "false" } as unknown as Env;
const get = (path: string) => worker.fetch(new Request(`https://x${path}`, { headers: { Authorization: `Basic ${btoa("me:pw")}` } }), env, ctx);

beforeAll(async () => {
  vi.stubGlobal("fetch", async () => {
    throw new Error("no network in tests");
  });
  const now = Date.now();
  const run = (sql: string, ...p: unknown[]) => env.DB.prepare(sql).bind(...p).run();
  await run(`INSERT INTO settings (key, value) VALUES ('ig_account_id', '123')`);
  for (const [id, net] of [["a1", "instagram"], ["a2", "linkedin"]])
    await run(`INSERT INTO hub_accounts (id, workspace_id, network, external_id, name, status, created_at, updated_at) VALUES (?1, 'default', ?2, ?1, 'Conta ' || ?2, ?3, 1, 1)`, id, net, net === "linkedin" ? "reconnect" : "ok");
  for (let i = 0; i < 7; i++) {
    await run(`INSERT INTO hub_posts (id, workspace_id, status, scheduled_at, created_at, updated_at) VALUES (?1, 'default', 'failed', ?2, ?2, ?2)`, `p${i}`, now - i * 1000);
    await run(`INSERT INTO hub_variants (id, post_id, account_id, caption, status, error, updated_at) VALUES (?1, ?2, 'a1', 'legenda', 'failed', 'recusado', ?3)`, `v${i}`, `p${i}`, now);
  }
  await run(`INSERT INTO leads (subscriber_id, username, first_name, stage, created_at, last_inbound_at) VALUES ('555', 'ana', 'Ana', 'link_sent', ?1, ?1)`, now);
  await run(`INSERT INTO messages (subscriber_id, role, text, created_at, mid) VALUES ('555', 'lead', 'oi', ?1, 'm1')`, now);
  await run(`INSERT INTO errors (kind, detail, created_at) VALUES ('public reply', 'boom', ?1)`, now);
  await run(`INSERT INTO triggers (id, source, keyword, name, dm, enabled, created_at) VALUES (1, 'comment', 'GUIA', 'Guia', 'aqui', 1, ?1)`, now);
  await run(`INSERT INTO flow_nodes (trigger_id, id, kind, data, x, y) VALUES (1, 'trigger', 'trigger', '{}', 0, 0)`);
});
afterAll(() => {
  vi.unstubAllGlobals();
});

const PAGES = [
  "/admin/hub",
  "/admin/hub/compose",
  "/admin/hub/compose?post=p0",
  "/admin/hub/calendar",
  "/admin/hub/calendar?view=week",
  "/admin/hub/analytics",
  "/admin/hub/analytics?account=a2",
  "/admin/hub/accounts",
  "/admin/hub/workspaces",
  "/admin/hub/posts/p0",
  "/admin/dashboard",
  "/admin/contacts",
  "/admin/automations",
  "/admin/ai",
  "/admin/inbox",
  "/admin/inbox/555",
  "/admin/settings",
  "/admin/profile",
  "/admin/help",
  "/admin/flows/1",
  "/admin/flows/icebreakers",
  "/admin/flows/menu",
];

describe("console smoke test", () => {
  it.each(PAGES)("%s renders", async (path) => {
    const res = await get(path);
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain('lang="pt-BR"');
    expect(html).not.toContain("Ocupado por um instante"); // the router's error page
    expect(html).not.toContain("Não deu para buscar"); // a card that swallowed its error
    expect(html).not.toMatch(DASH);
  });

  it("says what each network can't do, and shows stored ids as words", async () => {
    const text = async (p: string) => (await get(p)).text();
    const compose = await text("/admin/hub/compose");
    expect(compose).toContain("Foto JPEG até 8 MB");
    expect(compose).toContain("o acesso vale 60 dias");
    expect(await text("/admin/hub/analytics")).toContain("LinkedIn sem métricas");
    expect(await text("/admin/hub")).toContain("Mais 2 falhas");
    expect(await text("/admin/dashboard")).toContain("Resposta pública ×1");
    expect(await text("/admin/flows/1")).toContain('"link_sent":"Link enviado"');
  });
});
