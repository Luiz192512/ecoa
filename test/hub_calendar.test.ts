import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeD1 } from "./d1shim";

vi.mock("../src/hub/publish", () => ({ getPost: vi.fn(), savePost: vi.fn(), listPosts: vi.fn(async () => []), cancelPost: vi.fn(), retryVariant: vi.fn() }));

import { saveWorkspace } from "../src/hub/accounts";
import { cancelPost, getPost, listPosts, retryVariant, type PostView } from "../src/hub/publish";
import type { HubEnv } from "../src/hub/types";
import { calendarPage, calendarRange, deleteDraft, postAction, postPage } from "../src/hub/ui/calendar";
import { localParts } from "../src/hub/ui/compose";

const DASH = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const makeEnv = () => ({ DB: makeD1() }) as unknown as HubEnv;
type V = PostView["variants"][number];
const variant = (o: Partial<V> = {}): V => ({ id: "v1", accountId: "a1", network: "instagram", accountName: "@loja", caption: "Café <forte>\nsegunda linha", mediaKeys: ["k"], options: {}, status: "scheduled", url: null, error: null, publishedAt: null, ...o });
const view = (o: Partial<PostView> = {}): PostView => ({ id: "p1", workspaceId: "default", status: "scheduled", scheduledAt: Date.UTC(2026, 11, 10, 22), createdAt: 1, variants: [variant()], ...o });
const cal = async (env: HubEnv, q: string, who: "admin" | "review" = "admin") => (await calendarPage(env, new Request(`https://x/admin/hub/calendar${q}`), who)).text();
const page = async (env: HubEnv, q = "", who: "admin" | "review" = "admin") => (await postPage(env, new Request(`https://x/admin/hub/posts/p1${q}`), who, "p1")).text();
const act = (env: HubEnv, fields: Record<string, string>) => postAction(env, new Request("https://x/admin/hub/posts/p1", { method: "POST", body: new URLSearchParams(fields) }), "p1");

beforeEach(() => {
  vi.mocked(getPost).mockReset();
  vi.mocked(listPosts).mockReset().mockResolvedValue([]);
  vi.mocked(cancelPost).mockReset();
  vi.mocked(retryVariant).mockReset();
});

describe("calendar range", () => {
  it("covers whole weeks of the month, Monday first, in Brasília days", () => {
    const r = calendarRange("month", "2026-12-15");
    expect(r.days.length).toBe(35);
    expect(r.days[0]).toBe("2026-11-30");
    expect(r.days.at(-1)).toBe("2027-01-03");
    expect(r.from).toBe(Date.UTC(2026, 10, 30, 3));
    expect(r.to).toBe(Date.UTC(2027, 0, 4, 3));
    expect(r.title).toBe("Dezembro de 2026");
    expect([r.prev, r.next]).toEqual(["2026-11-01", "2027-01-01"]);
    // February 2027 starts on a Monday and ends on a Sunday: exactly four weeks.
    expect(calendarRange("month", "2027-02-01").days).toHaveLength(28);
    expect(calendarRange("month", "2026-01-31").prev).toBe("2025-12-01");
  });

  it("weeks cross month and year boundaries", () => {
    const r = calendarRange("week", "2026-12-30");
    expect(r.days).toEqual(["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]);
    expect(r.title).toBe("28 dez 2026 a 3 jan 2027");
    expect(calendarRange("week", "2026-12-16").title).toBe("14 a 20 dez 2026");
    expect([r.prev, r.next]).toEqual(["2026-12-21", "2027-01-04"]);
    expect(r.to - r.from).toBe(7 * 86_400_000);
  });
});

describe("calendar page", () => {
  it("places posts on their Brasília day with brand tint, glyphs and status", async () => {
    const env = makeEnv();
    await env.DB.prepare("UPDATE hub_workspaces SET color = '#7a4a2a' WHERE id = 'default'").run();
    // 01:30 UTC on Dec 11 is still Dec 10 in Brasília.
    vi.mocked(listPosts).mockResolvedValue([
      view({ scheduledAt: Date.UTC(2026, 11, 11, 1, 30) }),
      view({ id: "p2", status: "failed", variants: [variant({ status: "failed", error: "imagem recusada", network: "facebook" })] }),
    ]);
    const out = await cal(env, "?view=month&d=2026-12-15");
    const r = calendarRange("month", "2026-12-15");
    expect(vi.mocked(listPosts).mock.calls[0].slice(1)).toEqual([r.from, r.to, undefined]);
    expect(out).toContain("Dezembro de 2026");
    expect(out).toContain("--b:#7a4a2a");
    expect(out).toContain("<b style=\"font-variant-numeric:tabular-nums\">22:30</b>");
    expect(out).toContain("Café &#60;forte&#62;");
    expect(out).not.toContain("Café <forte>");
    expect(out).toContain("Falhou: imagem recusada");
    expect(out).toContain('href="/admin/hub/posts/p2"');
    expect(out).toContain("Horário de Brasília");
    expect(out).toContain('aria-current="true">Mês</a>');
    expect(out).not.toContain("Mês livre");
    expect(out).not.toMatch(DASH);
    // The 22:30 chip sits in the Dec 10 cell.
    const cell10 = out.split('<li class="day').find((c) => c.includes('<span class="sr">qui, </span>10<'))!;
    expect(cell10).toContain("22:30");
  });

  it("caps chips per day with a link to the week", async () => {
    const env = makeEnv();
    vi.mocked(listPosts).mockResolvedValue([1, 2, 3, 4, 5].map((i) => view({ id: `p${i}`, scheduledAt: Date.UTC(2026, 11, 10, 12 + i) })));
    const out = await cal(env, "?d=2026-12-01");
    expect(out).toContain("mais 2 posts");
    expect(out).toContain("view=week&#38;d=2026-12-10");
  });

  it("filters by brand, shows today and the empty state", async () => {
    const env = makeEnv();
    const b = await saveWorkspace(env.DB, { name: "Ateliê <Lua>", color: "#6d4fc2" }, 5);
    const out = await cal(env, `?view=week&ws=${b}`);
    expect(vi.mocked(listPosts).mock.calls[0][3]).toBe(b);
    expect(out).toContain("Semana livre");
    expect(out).toContain("em Ateliê &#60;Lua&#62;");
    expect(out).toContain('aria-current="date"');
    const today = localParts(Date.now()).date;
    expect(out).toContain(`/admin/hub/compose?date=${today}`);
    expect(await cal(env, "?ws=nope")).not.toContain("em Ateliê");
  });

  it("hides creating for the review login", async () => {
    const out = await cal(makeEnv(), "", "review");
    expect(out).not.toContain(">Criar post</a>");
    expect(out).not.toContain("/admin/hub/compose?date=");
  });
});

describe("post page", () => {
  it("shows each variant, links and the actions that fit", async () => {
    vi.mocked(getPost).mockResolvedValue(
      view({
        status: "partial",
        variants: [
          variant({ status: "published", url: "https://instagram.com/p/x", publishedAt: Date.UTC(2026, 11, 10, 22) }),
          variant({ id: "v2", network: "facebook", accountName: "Página", status: "failed", error: "Token <expirado>", url: "javascript:alert(1)" }),
        ],
      }),
    );
    const out = await page(makeEnv());
    expect(out).toContain('href="https://instagram.com/p/x"');
    expect(out).not.toContain("javascript:");
    expect(out).toContain("Token &#60;expirado&#62;");
    expect(out).toContain('name="variant" value="v2"');
    expect(out).toContain("Tentar de novo");
    expect(out).toContain("Parcial");
    expect(out).not.toContain("Cancelar agendamento");
    expect(out).not.toContain(">Editar</a>");
    expect(out).not.toMatch(DASH);
  });

  it("offers cancel and edit on a scheduled post, delete on a draft, nothing to review", async () => {
    const env = makeEnv();
    vi.mocked(getPost).mockResolvedValue(view());
    const s = await page(env, "?ok=schedule");
    expect(s).toContain("Post agendado.");
    expect(s).toContain("Agendado para 10 dez 2026, 19:00 (Brasília)");
    expect(s).toContain('value="cancel"');
    expect(s).toContain('href="/admin/hub/compose?post=p1">Editar</a>');
    expect(s).not.toContain('value="delete"');
    vi.mocked(getPost).mockResolvedValue(view({ status: "draft", scheduledAt: null }));
    expect(await page(env)).toContain('value="delete"');
    vi.mocked(getPost).mockResolvedValue(view({ status: "failed", variants: [variant({ status: "failed" })] }));
    const ro = await page(env, "", "review");
    expect(ro).not.toContain("<form");
    expect(ro).not.toContain(">Editar</a>");
  });
});

describe("postAction", () => {
  it("cancels only scheduled posts", async () => {
    const env = makeEnv();
    vi.mocked(getPost).mockResolvedValue(view());
    const res = await act(env, { action: "cancel" });
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("https://x/admin/hub/posts/p1?ok=cancel");
    expect(cancelPost).toHaveBeenCalledWith(env, "p1", expect.any(Number));
    vi.mocked(getPost).mockResolvedValue(view({ status: "published" }));
    expect((await act(env, { action: "cancel" })).headers.get("Location")).toContain("erro=state");
    expect(cancelPost).toHaveBeenCalledTimes(1);
  });

  it("retries only a failed variant of this post", async () => {
    const env = makeEnv();
    vi.mocked(getPost).mockResolvedValue(view({ status: "failed", variants: [variant({ status: "failed" }), variant({ id: "v2", status: "published" })] }));
    expect((await act(env, { action: "retry", variant: "v1" })).headers.get("Location")).toContain("ok=retry");
    expect(retryVariant).toHaveBeenCalledWith(env, "v1", expect.any(Number));
    expect((await act(env, { action: "retry", variant: "v2" })).headers.get("Location")).toContain("erro=state");
    expect((await act(env, { action: "retry", variant: "other" })).headers.get("Location")).toContain("erro=state");
    expect(retryVariant).toHaveBeenCalledTimes(1);
  });

  it("refuses unknown actions and missing posts", async () => {
    const env = makeEnv();
    vi.mocked(getPost).mockResolvedValue(null);
    expect((await act(env, { action: "cancel" })).status).toBe(404);
    vi.mocked(getPost).mockResolvedValue(view());
    expect((await act(env, { action: "explode" })).status).toBe(400);
  });

  it("deletes a never-queued draft with its variants and automation links, and keeps one that was queued", async () => {
    const env = makeEnv();
    await env.DB.prepare("INSERT INTO hub_accounts (id, workspace_id, network, external_id, name, status, dm_engine, created_at, updated_at) VALUES ('a1', 'default', 'facebook', 'a1', 'P', 'ok', 0, 1, 1)").run();
    const ins = async (post: string, status: string, vstatus: string, publishKey: string | null) => {
      await env.DB.prepare("INSERT INTO hub_posts (id, workspace_id, status, created_at, updated_at) VALUES (?, 'default', ?, 1, 1)").bind(post, status).run();
      await env.DB.prepare("INSERT INTO hub_variants (id, post_id, account_id, status, publish_key) VALUES (?, ?, 'a1', ?, ?)").bind(`${post}v`, post, vstatus, publishKey).run();
      await env.DB.prepare("INSERT INTO hub_post_automations (variant_id, trigger_id) VALUES (?, 7)").bind(`${post}v`).run();
    };
    await ins("p1", "draft", "draft", null);
    await ins("p2", "draft", "draft", "k2"); // went to the queue once, then cancelled
    await ins("p3", "scheduled", "scheduled", null);
    vi.mocked(getPost).mockResolvedValue(view({ status: "draft" }));
    const res = await act(env, { action: "delete" });
    expect(res.headers.get("Location")).toBe("https://x/admin/hub/calendar?ok=deleted");
    const count = async (sql: string) => (await env.DB.prepare(sql).first<{ n: number }>())!.n;
    expect(await count("SELECT COUNT(*) AS n FROM hub_posts WHERE id = 'p1'")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM hub_variants WHERE post_id = 'p1'")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM hub_post_automations WHERE variant_id = 'p1v'")).toBe(0);
    expect(await deleteDraft(env.DB, "p2")).toBe(false);
    expect(await deleteDraft(env.DB, "p3")).toBe(false);
    expect(await count("SELECT COUNT(*) AS n FROM hub_variants WHERE post_id IN ('p2', 'p3')")).toBe(2);
    expect(await count("SELECT COUNT(*) AS n FROM hub_post_automations")).toBe(2);
    vi.mocked(getPost).mockResolvedValue(view({ id: "p2", status: "draft" }));
    expect((await postAction(env, new Request("https://x/admin/hub/posts/p2", { method: "POST", body: new URLSearchParams({ action: "delete" }) }), "p2")).headers.get("Location")).toContain("erro=queued");
  });
});
