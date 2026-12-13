// The DESIGN.md features added after the screen pass: brand switcher, "Personalizado" period, calendar network filter
// and reschedule, composer switches and checklist, "Conectar conta".
import { describe, expect, it } from "vitest";
import { saveWorkspace } from "../src/hub/accounts";
import { getPost, savePost } from "../src/hub/publish";
import { hubRoute } from "../src/hub/routes";
import type { HubEnv } from "../src/hub/types";
import { brandParam, localParts, zonedUtc } from "../src/hub/ui/compose";
import { addDays, pickPeriod } from "../src/hub/ui/home";
import { makeD1 } from "./d1shim";

const DAY = 86_400_000;
const makeEnv = () => ({ DB: makeD1() }) as unknown as HubEnv;
const acc = (env: HubEnv, id: string, network: string, ws = "default") =>
  env.DB.prepare("INSERT INTO hub_accounts (id, workspace_id, network, external_id, name, status, dm_engine, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'ok', 0, 1, 1)")
    .bind(id, ws, network, id, `conta ${id}`)
    .run();
const call = async (env: HubEnv, path: string, init: RequestInit = {}, who: "admin" | "review" = "admin") => {
  const req = new Request(`https://x${path}`, init);
  return (await hubRoute(env, req, new URL(req.url).pathname, who))!;
};
const text = async (env: HubEnv, path: string, init: RequestInit = {}, who: "admin" | "review" = "admin") => (await call(env, path, init, who)).text();

async function twoBrands() {
  const env = makeEnv();
  const lua = await saveWorkspace(env.DB, { name: "Ateliê Lua", color: "#6d4fc2" }, 5);
  await acc(env, "fb1", "facebook");
  await acc(env, "ig2", "instagram", lua);
  return { env, lua };
}

describe("brand switcher", () => {
  it("reads ?ws first (empty means all), then the cookie", () => {
    const req = (q: string, cookie = "tz=180; ws=abc") => new Request(`https://x/admin/hub${q}`, { headers: { Cookie: cookie } });
    expect(brandParam(req(""))).toBe("abc");
    expect(brandParam(req("?ws=zzz"))).toBe("zzz");
    expect(brandParam(req("?ws="))).toBe("");
    expect(brandParam(req("", "news=1"))).toBe("");
  });

  it("is in the sidebar and the cookie filters Início, Analytics, Contas and Criar post", async () => {
    const { env, lua } = await twoBrands();
    const headers = { Cookie: `ws=${lua}` };
    const all = await text(env, "/admin/hub/accounts");
    expect(all).toContain('<details class="bsw">');
    expect(all).toContain(`data-brand="${lua}" data-color="#6d4fc2"`);
    expect(all).toContain("conta fb1");
    for (const path of ["/admin/hub", "/admin/hub/analytics", "/admin/hub/accounts"]) {
      const out = await text(env, path, { headers });
      expect(out, path).toContain("conta ig2");
      expect(out, path).not.toContain("conta fb1");
    }
    expect(await text(env, "/admin/hub/compose", { headers })).toContain(`<option value="${lua}" selected>`);
  });
});

describe("Personalizado period", () => {
  const now = zonedUtc("2026-12-13", "12:00");
  const pick = (q: string) => pickPeriod(new URLSearchParams(q), now);

  it("takes from and to, and compares with the same number of days before", () => {
    const { p, error } = pick("range=custom&from=2026-11-01&to=2026-11-10");
    expect(error).toBe("");
    expect([p.from, p.to, p.days, p.prevFrom, p.prevTo]).toEqual(["2026-11-01", "2026-11-10", 10, "2026-10-22", "2026-10-31"]);
    expect(p.toMs).toBe(zonedUtc("2026-11-11", "00:00"));
  });

  it("keeps the last 30 days and says why when the dates make no sense", () => {
    for (const q of ["from=2026-11-10&to=2026-11-01", "from=2026-12-01&to=2026-12-20", "from=2024-01-01&to=2026-12-01", "from=2026-02-31&to=2026-12-01", "from=2026-12-01"]) {
      const { p, error } = pick(`range=custom&${q}`);
      expect(error, q).not.toBe("");
      expect([p.from, p.to], q).toEqual(["2026-11-14", "2026-12-13"]);
    }
    expect(pick("range=custom").error).toBe("");
    expect(pick("range=7d").p.range).toBe("7d");
  });

  it("shows the two date fields on Início and Analytics and keeps the dates in links", async () => {
    const { env } = await twoBrands();
    for (const path of ["/admin/hub", "/admin/hub/analytics"]) {
      const out = await text(env, `${path}?range=custom&from=2026-01-05&to=2026-01-09`);
      expect(out, path).toContain('name="from" value="2026-01-05"');
      expect(out, path).toContain('name="to" value="2026-01-09"');
      expect(out, path).toContain('aria-current="true">Personalizado</a>');
    }
    expect(await text(env, "/admin/hub/analytics?range=custom&from=2026-01-05&to=2026-01-09")).toContain("range=custom&#38;from=2026-01-05&#38;to=2026-01-09&#38;format=csv");
    expect(await text(env, "/admin/hub")).not.toContain('name="from"');
  });
});

describe("calendar", () => {
  const future = addDays(localParts(Date.now()).date, 3);
  const later = addDays(future, 2);
  async function withPost(draft = false) {
    const env = makeEnv();
    await acc(env, "fb1", "facebook");
    const res = await savePost(env, { workspaceId: "default", scheduledAt: zonedUtc(future, "19:00"), draft, variants: [{ accountId: "fb1", caption: "Oi do calendário", mediaKeys: [], options: {} }] }, Date.now());
    return { env, id: (res as { id: string }).id };
  }
  const move = (env: HubEnv, id: string, date: string, who: "admin" | "review" = "admin") =>
    call(env, `/admin/hub/posts/${id}`, { method: "POST", body: new URLSearchParams({ action: "move", date, back: "view=week&d=2026-01-01&ok=x" }) }, who);

  it("filters by network", async () => {
    const { env } = await withPost();
    const cal = (net: string) => text(env, `/admin/hub/calendar?d=${future}${net}`);
    expect(await cal("")).toContain("Oi do calendário");
    expect(await cal("&net=facebook")).toContain("Oi do calendário");
    expect(await cal("&net=instagram,linkedin")).not.toContain("Oi do calendário");
    expect(await cal("&net=none")).not.toContain("Oi do calendário");
    expect(await cal("&net=facebook")).toContain('value="instagram,facebook" aria-pressed="false"');
  });

  it("moves a scheduled or draft post to another day at the same time", async () => {
    for (const draft of [false, true]) {
      const { env, id } = await withPost(draft);
      const res = await move(env, id, later);
      expect(res.headers.get("Location")).toBe("https://x/admin/hub/calendar?view=week&d=2026-01-01&ok=moved");
      const p = (await getPost(env.DB, id))!;
      expect(p.scheduledAt).toBe(zonedUtc(later, "19:00"));
      expect(p.status).toBe(draft ? "draft" : "scheduled");
    }
  });

  it("refuses past or bad dates, posts that already left, and the review login", async () => {
    const { env, id } = await withPost();
    const at = zonedUtc(future, "19:00");
    for (const date of [addDays(localParts(Date.now()).date, -1), "2026-02-31", "nope", addDays(future, 500)]) {
      expect((await move(env, id, date)).headers.get("Location"), date).toContain("erro=past");
    }
    expect((await move(env, id, later, "review")).status).toBe(403);
    for (const status of ["publishing", "published", "partial", "failed"]) {
      await env.DB.prepare("UPDATE hub_posts SET status = ? WHERE id = ?").bind(status, id).run();
      expect((await move(env, id, later)).headers.get("Location"), status).toContain("erro=state");
    }
    expect((await getPost(env.DB, id))!.scheduledAt).toBe(at);
  });

  it("makes only drafts and scheduled posts draggable, never for the review login", async () => {
    const { env, id } = await withPost();
    const cal = (who: "admin" | "review" = "admin") => text(env, `/admin/hub/calendar?d=${future}`, {}, who);
    const out = await cal();
    expect(out).toContain(`data-move="${id}"`);
    expect(out).toContain(`data-day="${future}"`);
    const js = out.slice(out.lastIndexOf("<script>") + 8, out.lastIndexOf("</script>"));
    expect(() => new Function(js)).not.toThrow();
    const ro = await cal("review");
    expect(ro).not.toContain("data-move=");
    expect(ro).not.toContain("data-day=");
    expect(ro).not.toContain('id="cal-mv"');
    await env.DB.prepare("UPDATE hub_posts SET status = 'published' WHERE id = ?").bind(id).run();
    expect(await cal()).toContain('draggable="false"');
    expect(await cal()).not.toContain("data-move=");
  });
});

describe("composer switches and checklist", () => {
  it("has one 'Publicar no' switch per account", async () => {
    const env = makeEnv();
    await acc(env, "fb1", "facebook");
    await acc(env, "li1", "linkedin");
    const out = await text(env, "/admin/hub/compose");
    expect(out).toContain('type="checkbox" role="switch" value="fb1"');
    expect(out).toContain("Publicar no Facebook");
    expect(out).toContain("Publicar no LinkedIn");
    expect(out).toContain('id="cx-checks"');
  });

  it("check: true answers what a save would refuse and writes nothing", async () => {
    const env = makeEnv();
    await acc(env, "fb1", "facebook");
    await acc(env, "ig1", "instagram");
    const check = async (variants: unknown[]) =>
      (await (await call(env, "/admin/hub/compose", { method: "POST", body: JSON.stringify({ check: true, draft: true, scheduledAt: null, workspaceId: "default", variants }) })).json()) as {
        errors: Record<string, string[]>;
      };
    const v = (accountId: string, extra: Record<string, unknown> = {}) => ({ accountId, caption: "Oi", mediaKeys: [], options: {}, ...extra });
    const res = await check([v("fb1"), v("ig1")]);
    expect(res.errors.fb1).toBeUndefined();
    expect(res.errors.ig1[0]).toContain("adicione ao menos");
    // An automation problem does not hide the other accounts' checks.
    const both = await check([v("fb1", { triggerIds: [9] }), v("ig1")]);
    expect(both.errors.fb1[0]).toContain("Automação");
    expect(both.errors.ig1[0]).toContain("adicione ao menos");
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM hub_posts").first()).toEqual({ n: 0 });
  });
});

describe("Contas", () => {
  it("has Conectar conta in the title bar, per brand, for the admin only", async () => {
    const { env, lua } = await twoBrands();
    const out = await text(env, "/admin/hub/accounts");
    const bar = out.slice(out.indexOf('<header class="tb">'), out.indexOf("</header>"));
    expect(bar).toContain("Conectar conta");
    expect(bar).toContain(`/admin/hub/oauth/linkedin/start?workspace=${lua}`);
    expect(await text(env, "/admin/hub/accounts", {}, "review")).not.toContain("Conectar conta");
  });
});
