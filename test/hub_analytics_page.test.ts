import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeD1 } from "./d1shim";

vi.mock("../src/hub/analytics", () => ({ kpis: vi.fn(), series: vi.fn(), topPosts: vi.fn(), bestTimes: vi.fn(), exportCsv: vi.fn() }));
vi.mock("../src/hub/engine", () => ({ dmMetrics: vi.fn(), topAutomations: vi.fn(async () => []) }));

import { ensureDmAccount, saveAccount } from "../src/hub/accounts";
import { bestTimes, exportCsv, kpis, series, topPosts, type Kpis } from "../src/hub/analytics";
import { importKey } from "../src/hub/crypto";
import { dmMetrics } from "../src/hub/engine";
import type { HubEnv, Network } from "../src/hub/types";
import { analyticsPage } from "../src/hub/ui/analytics";
import { setSetting } from "../src/db";

const SECRET = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
const DASH = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const makeEnv = () => ({ DB: makeD1(), HUB_TOKEN_KEY: SECRET }) as unknown as HubEnv;
const get = (env: HubEnv, q = "", who: "admin" | "review" = "admin") => analyticsPage(env, new Request(`https://x/admin/hub/analytics${q}`), who);
const html = async (env: HubEnv, q = "", who: "admin" | "review" = "admin") => (await get(env, q, who)).text();
const K = (o: Partial<Kpis> = {}): Kpis => ({ followers: 18420, reach: 41230, views: 111320, engagements: 1980, clicks: 1026, posts: 9, engagementRate: 0.048, ...o });
const grid = () => Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => null as number | null));

async function add(env: HubEnv, network: Network, name: string) {
  return saveAccount(env.DB, "default", { network, externalId: name, name, avatarUrl: null, scopes: [], tokenExpiresAt: null }, { access: "t", expiresAt: null }, await importKey(SECRET), 1);
}

beforeEach(() => {
  vi.mocked(kpis).mockReset().mockResolvedValue({ now: K(), before: K({ posts: 9, reach: 50000 }) });
  vi.mocked(series).mockReset().mockResolvedValue([{ day: "2026-12-01", reach: 100, views: 1, followers: 1 }, { day: "2026-12-02", reach: 200, views: 1, followers: 1 }]);
  vi.mocked(topPosts).mockReset().mockResolvedValue([]);
  vi.mocked(bestTimes).mockReset().mockResolvedValue(grid());
  vi.mocked(exportCsv).mockReset().mockResolvedValue("﻿day,account\n2026-12-01,a\n");
  vi.mocked(dmMetrics).mockReset().mockResolvedValue({ from: 0, to: 1, messagesIn: 1284, people: 300, newContacts: 312, reach: 100, opened: 1, clicked: 1, replyRate: 0.91, ctr: 0.186 });
});

describe("Analytics", () => {
  it("shows the empty state with no accounts", async () => {
    const out = await html(makeEnv());
    expect(out).toContain("Nenhuma conta conectada");
    expect(out).not.toContain("Exportar CSV");
  });

  it("hides the best-times sentence when no slot had engagement", async () => {
    const env = makeEnv();
    await add(env, "facebook", "Página");
    const g = grid();
    g[1][10] = 0;
    vi.mocked(bestTimes).mockResolvedValue(g);
    const out = await html(env);
    expect(out).toContain('<table class="hm"');
    expect(out).not.toContain("Contorno");
  });

  it("renders tabs, KPI band, chart, heatmap, top posts and the DM block, escaped", async () => {
    const env = makeEnv();
    await setSetting(env.DB, "ig_account_id", "999");
    await ensureDmAccount(env.DB, "minha<loja>", 1);
    await add(env, "linkedin", "Marina");
    const g = grid();
    g[3][18] = 12.5;
    g[2][12] = 8;
    g[0][9] = 1;
    g[6][23] = 0.5;
    vi.mocked(bestTimes).mockResolvedValue(g);
    vi.mocked(topPosts).mockResolvedValue([
      { variantId: "v1", postId: "p1", accountId: "a", network: "instagram", caption: "Coado <na> V60\nmais", url: "https://instagram.com/p/x", publishedAt: Date.UTC(2026, 10, 28, 15), views: 14820, reach: 9000, engagements: 300 },
      { variantId: "v2", postId: "p2", accountId: "a", network: "facebook", caption: "", url: "javascript:alert(1)", publishedAt: Date.UTC(2026, 10, 28, 15), views: 1, reach: 1, engagements: 1 },
    ]);
    const out = await html(env, "?range=90d");
    expect(out).toContain("Todas as contas");
    expect(out).toContain("@minha&#60;loja&#62;");
    expect(out).not.toContain("<loja>");
    expect(out).toContain("Limitado pela rede");
    for (const l of ["Seguidores", "Visualizações", "Engajamento", "Cliques no link", "Posts"]) expect(out).toContain(`<span class="lbl">${l}</span>`);
    expect(out).toContain('<span title="soma do alcance de cada dia">Alcance somado</span>');
    expect(out).toContain("1.026");
    expect(out).toContain("4,8%");
    expect(out).toContain("−17,5%"); // reach 41.230 vs 50.000
    expect(out).toContain('class="lc"');
    expect(out).toContain("subindo de 100 para 200");
    // Heatmap: a table, 07h to 23h (widened), the top 3 ringed and labelled.
    expect(out).toContain('<table class="hm" aria-label=');
    expect(out).toContain(">07h<");
    expect(out).toContain(">23h<");
    expect(out.match(/class="top"/g)).toHaveLength(3);
    expect(out).toContain("12,5<span class=\"sr\">, melhor horário");
    expect(out).toContain("qui 18h, qua 12h, seg 09h");
    expect(out).toContain("Contorno = os 3 melhores horários");
    // Top posts: caption escaped, only https links.
    expect(out).toContain("Coado &#60;na&#62; V60");
    expect(out).toContain('href="https://instagram.com/p/x"');
    expect(out).not.toContain("javascript:");
    expect(out).toContain("14.820");
    // DM block.
    expect(out).toContain("Mensagens diretas");
    expect(out).toContain("Novos contatos");
    expect(out).toContain("312");
    expect(out).toContain('aria-current="true">90 dias');
    expect(out).toContain("format=csv");
    expect(out).not.toMatch(DASH);
  });

  it("narrows to one account, notes LinkedIn's limit and leaves out the DM block", async () => {
    const env = makeEnv();
    await setSetting(env.DB, "ig_account_id", "999");
    await ensureDmAccount(env.DB, "loja", 1);
    const li = await add(env, "linkedin", "Marina");
    const out = await html(env, `?account=${li}`);
    expect(vi.mocked(kpis).mock.calls[0][1]).toEqual([li]);
    expect(out).toContain("O LinkedIn não entrega métricas de perfil pessoal");
    expect(out).not.toContain("Mensagens diretas");
    expect(out).toContain(`account=${li}`);
    // An unknown account id means every account.
    await html(env, "?account=nope");
    expect(vi.mocked(kpis).mock.calls[1][1]).toHaveLength(2);
  });

  it("notes when there is no data yet", async () => {
    const env = makeEnv();
    await add(env, "facebook", "Página");
    vi.mocked(series).mockResolvedValue([{ day: "2026-12-01", reach: null, views: null, followers: null }]);
    expect(await html(env)).toContain("Os números aparecem algumas horas depois de conectar a conta.");
  });

  it("exports CSV with download headers for the range", async () => {
    const env = makeEnv();
    const fb = await add(env, "facebook", "Página");
    const res = await get(env, `?format=csv&range=7d&account=${fb}`);
    expect(res.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    const cd = res.headers.get("Content-Disposition")!;
    expect(cd).toMatch(/^attachment; filename="ecoa-analytics-\d{4}-\d{2}-\d{2}-\d{4}-\d{2}-\d{2}\.csv"$/);
    const [, from, to] = vi.mocked(exportCsv).mock.calls[0].slice(1) as [string[], string, string];
    expect(cd).toContain(`ecoa-analytics-${from}-${to}.csv`);
    expect(vi.mocked(exportCsv).mock.calls[0][1]).toEqual([fb]);
    expect(await res.text()).toContain("2026-12-01,a");
  });

  it("has no forms for the reviewer and shows an error card when metrics fail", async () => {
    const env = makeEnv();
    await add(env, "facebook", "Página");
    vi.mocked(kpis).mockRejectedValue(new Error("boom"));
    const out = await html(env, "", "review");
    expect(out).not.toContain("<form");
    expect(out).toContain("Não deu para buscar as métricas");
  });
});
