import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeD1 } from "./d1shim";
import { saveWorkspace } from "../src/hub/accounts";

vi.mock("../src/hub/publish", () => ({ getPost: vi.fn(), savePost: vi.fn(), listPosts: vi.fn(), cancelPost: vi.fn(), retryVariant: vi.fn() }));
vi.mock("../src/hub/media", () => ({ mediaInfo: vi.fn(async () => []) }));

import { getPost, savePost, type PostView } from "../src/hub/publish";
import type { HubEnv } from "../src/hub/types";
import { composePage, composePost, localParts, TZ_JS, zonedUtc } from "../src/hub/ui/compose";

const DASH = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const makeEnv = () => ({ DB: makeD1() }) as unknown as HubEnv;
const URL_ = "https://x/admin/hub/compose";

async function acc(env: HubEnv, id: string, network: string, name: string, dm = 0, ws = "default") {
  await env.DB.prepare("INSERT INTO hub_accounts (id, workspace_id, network, external_id, name, status, dm_engine, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'ok', ?, 1, 1)")
    .bind(id, ws, network, id, name, dm)
    .run();
}
async function trigger(env: HubEnv, name: string, mediaId: string, enabled = 1) {
  const r = await env.DB.prepare("INSERT INTO triggers (keyword, media_id, dm, enabled, created_at, source, name) VALUES ('QUERO', ?, 'oi', ?, 1, 'comment', ?) RETURNING id")
    .bind(mediaId, enabled, name)
    .first<{ id: number }>();
  return r!.id;
}
const html = async (env: HubEnv, q = "", who: "admin" | "review" = "admin") => (await composePage(env, new Request(URL_ + q), who)).text();
const post = (env: HubEnv, body: unknown) => composePost(env, new Request(URL_, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));

beforeEach(() => vi.mocked(getPost).mockReset().mockResolvedValue(null));

describe("Brasília time", () => {
  it("converts local wall time to UTC from the time zone, not a fixed offset", () => {
    expect(zonedUtc("2026-12-10", "19:00")).toBe(Date.UTC(2026, 11, 10, 22, 0));
    // Brazil had daylight saving until 2019: -02:00 in December 2018.
    expect(zonedUtc("2018-12-10", "19:00")).toBe(Date.UTC(2018, 11, 10, 21, 0));
    expect(localParts(Date.UTC(2027, 0, 1, 2, 30))).toEqual({ date: "2026-12-31", time: "23:30" });
  });

  it("the browser's copy gives the same answers", () => {
    const z = new Function(`${TZ_JS}; return zonedUtc;`)() as (d: string, t: string) => number;
    for (const [d, t] of [["2026-12-10", "19:00"], ["2018-12-10", "19:00"], ["2026-03-01", "00:00"]]) expect(z(d, t)).toBe(zonedUtc(d, t));
  });
});

describe("composer page", () => {
  it("renders brands, accounts, per-account tabs, formats and the waiting automations on the DM account only", async () => {
    const env = makeEnv();
    await acc(env, "ig1", "instagram", "@loja<b>", 1);
    await acc(env, "fb1", "facebook", "Página Café");
    await trigger(env, "Cupom <QUERO>", "next");
    await trigger(env, "Já ligada", "17890");
    await trigger(env, "Desligada", "next", 0);
    const out = await html(env);
    expect(out).toContain("<h1>Criar post</h1>");
    expect(out).toContain('<option value="default" selected>Principal</option>');
    expect(out).toContain('value="ig1" data-net="instagram" data-name="@loja&#60;b&#62;"');
    expect(out).toContain('role="tab" id="t-fb1"');
    expect(out).toContain("Formato no Instagram");
    expect(out).toContain('<option value="carousel">Carrossel</option>');
    expect(out).toContain('<option value="reel">Reel</option>');
    expect(out).toContain("Ao publicar, ativar automação");
    expect(out).toContain("Cupom &#60;QUERO&#62;");
    expect(out).not.toContain("Já ligada");
    expect(out).not.toContain("Desligada");
    expect(out.match(/data-trig aria-describedby/g)?.length).toBe(1);
    expect(out).toContain("Horário (Brasília)");
    expect(out).toContain('data-go="schedule"');
    expect(out).toContain("de 2.200 caracteres");
    expect(out).toContain("de 63.206 caracteres");
    // The page's own script is valid JavaScript (parsed, not run).
    const js = out.slice(out.lastIndexOf("<script>") + 8, out.lastIndexOf("</script>"));
    expect(js).toContain("zonedUtc");
    expect(() => new Function(js)).not.toThrow();
    expect(out).not.toMatch(DASH);
  });

  it("shows the empty state without accounts", async () => {
    const out = await html(makeEnv());
    expect(out).toContain("Nenhuma conta conectada");
    expect(out).toContain('href="/admin/hub/accounts">Conectar conta</a>');
  });

  it("is read-only for the review login", async () => {
    const env = makeEnv();
    await acc(env, "fb1", "facebook", "Página");
    const out = await html(env, "", "review");
    expect(out).toContain("inert");
    expect(out).not.toContain("data-go=");
    expect(out).not.toContain("<script>(function");
  });

  it("prefills an existing draft, escaping its caption, with the time in Brasília", async () => {
    const env = makeEnv();
    await acc(env, "fb1", "facebook", "Página");
    await acc(env, "li1", "linkedin", "Marina");
    vi.mocked(getPost).mockResolvedValue({
      id: "p1",
      workspaceId: "default",
      status: "scheduled",
      scheduledAt: Date.UTC(2026, 11, 10, 22, 0),
      createdAt: 1,
      variants: [{ id: "v1", accountId: "fb1", network: "facebook", accountName: "Página", caption: "Oi </textarea><script>x</script>", mediaKeys: [], options: { kind: "reel" }, status: "scheduled", url: null, error: null, publishedAt: null }],
    } as PostView);
    const out = await html(env, "?post=p1");
    expect(out).toContain("<h1>Editar post</h1>");
    expect(out).toContain('data-post="p1"');
    expect(out).toContain("Oi &#60;/textarea&#62;&#60;script&#62;x&#60;/script&#62;");
    expect(out).not.toContain("</textarea><script>x");
    expect(out).toContain('value="fb1" data-net="facebook" data-name="Página" aria-describedby="ea-fb1" checked');
    expect(out).not.toContain('value="li1" data-net="linkedin" data-name="Marina" aria-describedby="ea-li1" checked');
    expect(out).toContain('<option value="reel" selected>Reel</option>');
    expect(out).toContain('id="cx-date" type="date" value="2026-12-10"');
    expect(out).toContain('id="cx-time" type="time" value="19:00"');
  });

  it("refuses to edit a published post", async () => {
    const env = makeEnv();
    await acc(env, "fb1", "facebook", "Página");
    vi.mocked(getPost).mockResolvedValue({ id: "p1", workspaceId: "default", status: "published", scheduledAt: null, createdAt: 1, variants: [] });
    expect(await html(env, "?post=p1")).toContain("não pode mais ser editado");
  });
});

describe("composePost", () => {
  const good = (over: Record<string, unknown> = {}) => ({ workspaceId: "default", scheduledAt: null, variants: [{ accountId: "fb1", caption: "Oi", mediaKeys: ["default/a.jpg"], options: { kind: "post" } }], ...over });

  it("refuses bad JSON and bad shapes", async () => {
    const env = makeEnv();
    await acc(env, "fb1", "facebook", "Página");
    expect((await post(env, "{nope")).status).toBe(400);
    expect((await post(env, "[]")).status).toBe(400);
    expect((await post(env, good({ workspaceId: "nope" }))).status).toBe(400);
    expect((await post(env, good({ scheduledAt: "amanhã" }))).status).toBe(400);
    expect((await post(env, good({ variants: [] }))).status).toBe(400);
    expect((await post(env, good({ variants: [{ accountId: "fb1", caption: 5, mediaKeys: [] }] }))).status).toBe(400);
    expect((await post(env, good({ variants: [{ accountId: "fb1", caption: "", mediaKeys: ["../x y"] }] }))).status).toBe(400);
    expect((await post(env, good({ variants: [{ accountId: "fb1", caption: "", mediaKeys: [], options: { kind: "story" } }] }))).status).toBe(400);
    expect((await post(env, good({ scheduledAt: Date.now() - 3_600_000 }))).status).toBe(400);
    expect(savePost).not.toHaveBeenCalled();
  });

  it("refuses an account from another brand or unknown", async () => {
    const env = makeEnv();
    await acc(env, "fb1", "facebook", "Página");
    const x = await saveWorkspace(env.DB, { name: "X", color: "#123456" }, 2);
    await acc(env, "other", "facebook", "Outra", 0, x);
    for (const id of ["nope", "other"]) {
      const res = await post(env, good({ variants: [{ accountId: id, caption: "Oi", mediaKeys: [] }] }));
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toContain("Recarregue");
    }
  });

  it("caps captions and checks automations, answering errors per account", async () => {
    const env = makeEnv();
    await acc(env, "fb1", "facebook", "Página");
    await acc(env, "ig1", "instagram", "@loja", 1);
    const t = await trigger(env, "Cupom", "next");
    const res = await post(env, {
      workspaceId: "default",
      scheduledAt: null,
      variants: [
        { accountId: "fb1", caption: "x".repeat(63207), mediaKeys: [], options: {}, triggerIds: [t] },
        { accountId: "ig1", caption: "ok", mediaKeys: [], options: {}, triggerIds: [t + 99] },
      ],
    });
    expect(res.status).toBe(422);
    const { errors } = (await res.json()) as { errors: Record<string, string[]> };
    expect(errors.fb1.join(" ")).toContain("63.206");
    expect(errors.fb1.join(" ")).toContain("Automação só pode");
    expect(errors.ig1[0]).toContain("não está mais esperando");
    expect(savePost).not.toHaveBeenCalled();
  });

  it("passes a clean PostInput to savePost and relays its answer", async () => {
    const env = makeEnv();
    await acc(env, "ig1", "instagram", "@loja", 1);
    const t = await trigger(env, "Cupom", "next");
    vi.mocked(savePost).mockResolvedValueOnce({ id: "p9" });
    const at = Date.now() + 86_400_000;
    const res = await post(env, { workspaceId: "default", scheduledAt: at, variants: [{ accountId: "ig1", caption: "Oi", mediaKeys: ["default/a.jpg"], options: { kind: "reel", evil: 1 }, triggerIds: [t] }] });
    expect(await res.json()).toEqual({ id: "p9" });
    expect(vi.mocked(savePost).mock.calls[0][1]).toEqual({ workspaceId: "default", scheduledAt: at, variants: [{ accountId: "ig1", caption: "Oi", mediaKeys: ["default/a.jpg"], options: { kind: "reel" }, triggerIds: [t] }] });
    expect(vi.mocked(savePost).mock.calls[0][3]).toBeUndefined();

    vi.mocked(savePost).mockResolvedValueOnce({ errors: { ig1: ["Imagem 1:3 recusada."] } });
    const r2 = await post(env, { workspaceId: "default", scheduledAt: null, draft: true, variants: [{ accountId: "ig1", caption: "", mediaKeys: [], options: {} }] });
    expect(r2.status).toBe(422);
    expect(await r2.json()).toEqual({ errors: { ig1: ["Imagem 1:3 recusada."] } });
    expect(vi.mocked(savePost).mock.calls[1][1].draft).toBe(true);
  });

  it("only edits drafts and scheduled posts of the same brand", async () => {
    const env = makeEnv();
    await acc(env, "fb1", "facebook", "Página");
    vi.mocked(savePost).mockClear();
    expect((await post(env, good({ postId: "gone" }))).status).toBe(404);
    vi.mocked(getPost).mockResolvedValue({ id: "p1", workspaceId: "default", status: "published", scheduledAt: null, createdAt: 1, variants: [] });
    expect((await post(env, good({ postId: "p1" }))).status).toBe(409);
    vi.mocked(getPost).mockResolvedValue({ id: "p1", workspaceId: "default", status: "draft", scheduledAt: null, createdAt: 1, variants: [] });
    vi.mocked(savePost).mockResolvedValueOnce({ id: "p1" });
    expect(await (await post(env, good({ postId: "p1" }))).json()).toEqual({ id: "p1" });
    expect(vi.mocked(savePost).mock.calls[0][3]).toBe("p1");
  });
});
