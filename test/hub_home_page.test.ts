import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeD1 } from "./d1shim";

vi.mock("../src/hub/analytics", () => ({ kpis: vi.fn(), series: vi.fn(), topPosts: vi.fn(), bestTimes: vi.fn(), exportCsv: vi.fn() }));
vi.mock("../src/hub/engine", () => ({ dmMetrics: vi.fn(), topAutomations: vi.fn(async () => []) }));
vi.mock("../src/hub/publish", () => ({ getPost: vi.fn(), savePost: vi.fn(), listPosts: vi.fn(async () => []), cancelPost: vi.fn(), retryVariant: vi.fn() }));

import { ensureDmAccount, saveAccount, saveWorkspace } from "../src/hub/accounts";
import { kpis, series, type Kpis } from "../src/hub/analytics";
import { importKey } from "../src/hub/crypto";
import { dmMetrics } from "../src/hub/engine";
import { listPosts, type PostView } from "../src/hub/publish";
import type { DmMetrics, HubEnv, Network } from "../src/hub/types";
import { delta, homePage, parseRange, period } from "../src/hub/ui/home";
import { setSetting } from "../src/db";

const SECRET = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
const DASH = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const makeEnv = () => ({ DB: makeD1(), HUB_TOKEN_KEY: SECRET }) as unknown as HubEnv;
const html = async (env: HubEnv, q = "", who: "admin" | "review" = "admin") => (await homePage(env, new Request(`https://x/admin/hub${q}`), who)).text();
const K = (o: Partial<Kpis> = {}): Kpis => ({ followers: 18420, reach: 41230, views: 111320, engagements: 1980, clicks: 10, posts: 3, engagementRate: 0.048, ...o });
const DM: DmMetrics = { from: 0, to: 1, messagesIn: 1284, people: 300, newContacts: 40, reach: 100, opened: 50, clicked: 18, replyRate: 0.91, ctr: 0.186 };

async function add(env: HubEnv, ws: string, network: Network, name: string) {
  return saveAccount(env.DB, ws, { network, externalId: name, name, avatarUrl: null, scopes: [], tokenExpiresAt: null }, { access: "t", expiresAt: null }, await importKey(SECRET), 1);
}
type V = PostView["variants"][number];
const variant = (o: Partial<V> = {}): V => ({ id: "v1", accountId: "a1", network: "instagram", accountName: "@loja", caption: "Café <forte>", mediaKeys: [], options: {}, status: "scheduled", url: null, error: null, publishedAt: null, ...o });
const view = (o: Partial<PostView> = {}): PostView => ({ id: "p1", workspaceId: "default", status: "scheduled", scheduledAt: Date.now() + 3_600_000, createdAt: 1, variants: [variant()], ...o });

beforeEach(() => {
  vi.mocked(kpis).mockReset().mockResolvedValue({ now: K(), before: K({ followers: 18000, reach: 37600, engagementRate: 0.042 }) });
  vi.mocked(series).mockReset().mockResolvedValue([{ day: "2026-12-01", reach: 10, views: 20, followers: 1 }, { day: "2026-12-02", reach: null, views: null, followers: null }, { day: "2026-12-03", reach: 30, views: 2, followers: 1 }]);
  vi.mocked(dmMetrics).mockReset().mockResolvedValue(DM);
  vi.mocked(listPosts).mockReset().mockResolvedValue([]);
});

describe("period", () => {
  it("defaults to 30 days on bad input and covers whole Brasília days", () => {
    expect(parseRange("7d")).toBe("7d");
    expect(parseRange("90d")).toBe("90d");
    for (const bad of [null, "", "365d", "toString", "constructor"]) expect(parseRange(bad)).toBe("30d");
    // 01:30 UTC on Dec 8 is still Dec 7 in Brasília.
    const p = period("7d", Date.UTC(2026, 11, 8, 1, 30));
    expect([p.from, p.to, p.prevFrom, p.prevTo]).toEqual(["2026-12-01", "2026-12-07", "2026-11-24", "2026-11-30"]);
    expect(p.fromMs).toBe(Date.UTC(2026, 11, 1, 3));
    expect(p.toMs).toBe(Date.UTC(2026, 11, 8, 3));
  });

  it("deltas carry a sign, a triangle and the minus sign", () => {
    expect(delta(110, 100, "count")).toContain("+10,0%");
    expect(delta(90, 100, "count")).toContain("−10,0%");
    expect(delta(0.05, 0.04, "rate")).toContain("+1,0 p.p.");
    expect(delta(5, 0, "count")).toContain("sem comparação");
    expect(delta(null, 3, "count")).toContain("sem comparação");
    expect(delta(3, 3, "count")).toContain("igual");
  });
});

describe("Início", () => {
  it("shows the empty state when no account is connected", async () => {
    const env = makeEnv();
    const out = await html(env);
    expect(out).toContain("Nenhuma conta conectada");
    expect(out).toContain('href="/admin/hub/accounts"');
    expect(kpis).not.toHaveBeenCalled();
  });

  it("renders attention, week band, performance, DMs and next posts, escaped", async () => {
    const env = makeEnv();
    await setSetting(env.DB, "ig_account_id", "999");
    await ensureDmAccount(env.DB, "minhaloja", 1);
    const li = await add(env, "default", "linkedin", "Marina <b>Alves</b>");
    await env.DB.prepare("UPDATE hub_accounts SET status = 'reconnect' WHERE id = ?").bind(li).run();
    await add(env, "default", "facebook", "Página Café");
    const failed = view({ id: "p<2>", status: "failed", variants: [variant({ id: "v<9>", status: "failed", network: "facebook", error: "imagem <recusada>" })] });
    vi.mocked(listPosts).mockResolvedValue([view(), view({ id: "p3", status: "draft", scheduledAt: null }), failed]);
    const out = await html(env, "?range=7d");

    expect(out).toContain("LinkedIn: Marina &#60;b&#62;Alves&#60;/b&#62;");
    expect(out).not.toContain("<b>Alves</b>");
    expect(out).toContain('/admin/hub/oauth/linkedin/start?workspace=default');
    expect(out).toContain("imagem &#60;recusada&#62;");
    expect(out).toMatch(/Esta semana: <span><b>0<\/b> publicados<\/span><span><b>1<\/b> agendados<\/span><span><b>1<\/b> rascunho<\/span><span class="f"><b>1<\/b> falhou/);
    // Performance: pt-BR numbers, deltas, sparkline, LinkedIn note.
    expect(out).toContain("Desempenho por rede");
    expect(out).toContain("18.420");
    expect(out).toContain("+2,3%");
    expect(out).toContain("+0,6 p.p.");
    expect(out).toContain('role="img" aria-label="Alcance diário no Facebook');
    expect(out).toContain('<th scope="col" title="soma do alcance de cada dia">Alcance somado</th>');
    expect(out).toContain("O LinkedIn não dá métricas de perfil pessoal");
    // DMs from dmMetrics for the range, with a link to the full DM page.
    expect(out).toContain("Mensagens diretas");
    expect(out).toContain("1.284");
    expect(out).toContain("91,0%");
    expect(out).toContain("18,6%");
    expect(out).toContain('href="/admin/dashboard"');
    // Next posts: retry form for the failed variant, Continuar for the draft.
    expect(out).toContain('action="/admin/hub/posts/p%3C2%3E"');
    expect(out).toContain('name="variant" value="v&#60;9&#62;"');
    expect(out).toContain("Tentar de novo");
    expect(out).toContain("Continuar");
    expect(out).toContain("Criar post");
    expect(out).toContain('aria-current="true">7 dias');
    expect(out).not.toMatch(DASH);
  });

  it("is read-only for the reviewer", async () => {
    const env = makeEnv();
    const li = await add(env, "default", "linkedin", "Marina");
    await env.DB.prepare("UPDATE hub_accounts SET status = 'reconnect' WHERE id = ?").bind(li).run();
    vi.mocked(listPosts).mockResolvedValue([view({ status: "failed", variants: [variant({ status: "failed" })] }), view({ id: "p3", status: "draft" })]);
    const out = await html(env, "", "review");
    expect(out).not.toContain("<form");
    expect(out).not.toContain("/oauth/");
    expect(out).not.toContain("Continuar");
    expect(out).not.toContain(`class="b pri" href="/admin/hub/compose`);
  });

  it("scopes to the brand in ?ws and asks the metrics for the range", async () => {
    const env = makeEnv();
    const b = await saveWorkspace(env.DB, { name: "Ateliê Lua", color: "#6d4fc2" }, 5);
    await add(env, "default", "facebook", "Outra");
    const fb = await add(env, b, "facebook", "Página Lua");
    const out = await html(env, `?ws=${b}&range=bogus`);
    expect(out).toContain("Página Lua");
    expect(out).not.toContain("Outra");
    expect(vi.mocked(kpis).mock.calls[0][1]).toEqual([fb]);
    const [, , from, to] = vi.mocked(kpis).mock.calls[0];
    expect((Date.UTC(+to.slice(0, 4), +to.slice(5, 7) - 1, +to.slice(8)) - Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8))) / 86_400_000).toBe(29);
    expect(vi.mocked(listPosts).mock.calls.every((c) => c[3] === b)).toBe(true);
    // An unknown brand shows every account.
    const all = await html(env, "?ws=nope");
    expect(all).toContain("Outra");
  });

  it("shows an error card when the metrics fail, and keeps the rest", async () => {
    const env = makeEnv();
    await add(env, "default", "facebook", "Página Café");
    vi.mocked(kpis).mockRejectedValue(new Error("boom"));
    const out = await html(env);
    expect(out).toContain("Não deu para buscar as métricas");
    expect(out).toContain("Próximos posts");
  });
});
