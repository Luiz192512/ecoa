import { describe, expect, it } from "vitest";
import { makeD1 } from "./d1shim";
import { ensureDmAccount, getAccount, saveAccount, saveWorkspace } from "../src/hub/accounts";
import { importKey } from "../src/hub/crypto";
import { adapters } from "../src/hub/net";
import type { AccountDraft, HubEnv, Network, TokenSet } from "../src/hub/types";
import { accountsPage, accountsPost, expiry } from "../src/hub/ui/accounts";
import { setSetting } from "../src/db";

const SECRET = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
const DAY = 86_400_000;
const makeEnv = () => ({ DB: makeD1(), HUB_TOKEN_KEY: SECRET }) as unknown as HubEnv;
const URL_ = "https://x/admin/hub/accounts";
const html = async (env: HubEnv, query = "", who: "admin" | "review" = "admin") => (await accountsPage(env, new Request(URL_ + query), who)).text();
const post = (env: HubEnv, id: string, action: "disconnect" | "move", fields: Record<string, string> = {}) =>
  accountsPost(env, new Request(`${URL_}/${id}/${action}`, { method: "POST", body: new URLSearchParams(fields) }), id, action);

async function add(env: HubEnv, ws: string, network: Network, name: string, tokenExpiresAt: number | null) {
  const draft: AccountDraft = { network, externalId: name, name, avatarUrl: null, scopes: [], tokenExpiresAt };
  return saveAccount(env.DB, ws, draft, { access: `tok-${name}`, expiresAt: tokenExpiresAt }, await importKey(SECRET), 1);
}

async function withDm(env: HubEnv) {
  await setSetting(env.DB, "ig_account_id", "999");
  await ensureDmAccount(env.DB, "minhaloja", 1);
  return (await env.DB.prepare("SELECT id FROM hub_accounts WHERE dm_engine = 1").first<{ id: string }>())!.id;
}

describe("Contas page", () => {
  it("lists brands, their accounts, status chips and expiry texts", async () => {
    const env = makeEnv();
    const b = await saveWorkspace(env.DB, { name: "Ateliê <Lua>", color: "#6d4fc2" }, 5);
    const now = Date.now();
    await add(env, "default", "facebook", "Página Café", null);
    const li = await add(env, "default", "linkedin", "Marina Alves", now - 2 * DAY);
    await env.DB.prepare("UPDATE hub_accounts SET status = 'reconnect' WHERE id = ?").bind(li).run();
    const fb = await add(env, b, "facebook", "Página Lua", now + 3 * DAY - 1000);
    await env.DB.prepare("UPDATE hub_accounts SET status = 'limited' WHERE id = ?").bind(fb).run();
    await add(env, b, "instagram", "@lua", now + 40 * DAY);
    const out = await html(env);
    expect(out).toContain("<h1>Contas</h1>");
    expect(out).toContain("Principal");
    expect(out).toContain("Ateliê &#60;Lua&#62;");
    expect(out).toContain("Página do Facebook");
    expect(out).toContain("Perfil pessoal do LinkedIn");
    expect(out).toContain("Conta profissional do Instagram");
    expect(out).toContain("Acesso sem vencimento");
    expect(out).toMatch(/class="sub past">Expirou em \d+ [a-z]{3} \d{4}/);
    expect(out).toContain('class="sub soon">Vence em 3 dias, em ');
    expect(out).toContain("Acesso válido até ");
    expect(out).toMatch(/class="chip2 ok">.*OK<\/span>/);
    expect(out).toMatch(/class="chip2 reconnect">.*Reconectar<\/span>/);
    expect(out).toMatch(/class="chip2 limited">.*Limitado pela rede<\/span>/);
    // Reconnect for the LinkedIn row, renew for the one about to expire, connect links for missing networks.
    expect(out).toContain('<a class="b pri" href="/admin/hub/oauth/linkedin/start?workspace=default">Reconectar</a>');
    expect(out).toContain(`<a class="b" href="/admin/hub/oauth/facebook/start?workspace=${b}">Renovar acesso</a>`);
    expect(out).toContain('href="/admin/hub/oauth/facebook/start?workspace=default" aria-label="Conectar Instagram em Principal">Conectar Instagram</a>');
    expect(out).toContain('href="/admin/hub/oauth/instagram/start?workspace=default">Instagram sem Página do Facebook</a>');
    expect(out).toContain(`href="/admin/hub/oauth/linkedin/start?workspace=${b}"`);
    expect(out).not.toContain(">Conectar Facebook<");
    expect(out).toContain(`action="/admin/hub/accounts/${li}/move"`);
    expect(out).toContain(`action="/admin/hub/accounts/${li}/disconnect"`);
    expect(out).not.toMatch(new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`)); // no en or em dash in the UI
  });

  it("formats expiry", () => {
    expect(expiry(null, 0).text).toBe("Acesso sem vencimento");
    expect(expiry(Date.UTC(2026, 11, 13, 12), Date.UTC(2026, 11, 12, 12))).toEqual({ text: "Vence em 1 dia, em 13 dez 2026", cls: "soon" });
    expect(expiry(Date.UTC(2026, 11, 3, 12), Date.UTC(2026, 11, 7))).toEqual({ text: "Expirou em 3 dez 2026", cls: "past" });
    expect(expiry(Date.UTC(2027, 1, 4, 12), Date.UTC(2026, 11, 7)).text).toBe("Acesso válido até 4 fev 2027");
  });

  it("marks the DM account and disables its disconnect", async () => {
    const env = makeEnv();
    await withDm(env);
    await add(env, "default", "instagram", "@outra", null);
    const out = await html(env);
    expect(out).toContain("DMs e automações ligadas");
    expect(out).toContain('<button type="button" class="b dz" disabled');
    expect(out).toContain("A conta de DMs é trocada em");
    expect(out).toContain("Só publica e mostra métricas. DMs ficam em @minhaloja.");
    expect(out).not.toContain(">Conectar Instagram</a>");
  });

  it("shows ?ok and the fixed message for a known ?erro code", async () => {
    const env = makeEnv();
    expect(await html(env, "?ok=2")).toContain('<p class="msg ok" role="status">2 conta(s) conectada(s).</p>');
    expect(await html(env, "?ok=<b>")).not.toContain("conectada(s)");
    expect(await html(env, "?erro=expired")).toContain('role="alert">A conexão expirou ou não veio daqui. Tente conectar de novo.</p>');
    expect(await html(env, "?erro=network")).toContain('role="alert">Essa rede ainda não pode ser conectada.</p>');
  });

  it("never renders arbitrary ?erro text", async () => {
    const env = makeEnv();
    for (const text of ["Sua conta foi bloqueada, ligue para 0800", "<script>x</script> falhou", "toString", "__proto__"]) {
      const out = await html(env, `?erro=${encodeURIComponent(text)}`);
      expect(out).not.toContain('role="alert"');
      expect(out).not.toContain("0800");
      expect(out).not.toContain("<script>x");
    }
  });

  it("is read-only for the review login", async () => {
    const env = makeEnv();
    await add(env, "default", "facebook", "Página", null);
    const out = await html(env, "", "review");
    expect(out).toContain("Página");
    expect(out).not.toContain("<form");
    expect(out).not.toContain("/oauth/");
  });

  it("disconnect calls the adapter with the opened tokens and deletes the row", async () => {
    const env = makeEnv();
    const id = await add(env, "default", "facebook", "Página", null);
    const orig = adapters.facebook!.disconnect;
    const seen: TokenSet[] = [];
    adapters.facebook!.disconnect = async (_e, t) => {
      seen.push(t);
      throw new Error("network down"); // ignored
    };
    try {
      const res = await post(env, id, "disconnect");
      expect(res.status).toBe(303);
      expect(res.headers.get("Location")).toBe(URL_);
    } finally {
      adapters.facebook!.disconnect = orig;
    }
    expect(seen.map((t) => t.access)).toEqual(["tok-Página"]);
    expect(await getAccount(env.DB, id)).toBeNull();
  });

  it("disconnect with posts: unsent ones go, a published one keeps the account as Reconectar without its token", async () => {
    const env = makeEnv();
    const id = await add(env, "default", "facebook", "Página", null);
    const other = await add(env, "default", "linkedin", "Eu", null);
    const ins = (vid: string, pid: string, acc: string, status: string) =>
      env.DB.batch([
        env.DB.prepare("INSERT OR IGNORE INTO hub_posts (id, workspace_id, status, created_at, updated_at) VALUES (?, 'default', 'scheduled', 1, 1)").bind(pid),
        env.DB.prepare("INSERT INTO hub_variants (id, post_id, account_id, status) VALUES (?, ?, ?, ?)").bind(vid, pid, acc, status),
      ]);
    await ins("v1", "p1", id, "scheduled");
    await env.DB.prepare("INSERT INTO hub_post_automations (variant_id, trigger_id) VALUES ('v1', 3)").run();
    await ins("v2", "p2", id, "draft");
    await ins("v3", "p2", other, "draft"); // another account's variant on the same post stays
    await ins("v4", "p3", id, "failed");
    const orig = adapters.facebook!.disconnect;
    let revoked = 0;
    adapters.facebook!.disconnect = async () => void revoked++;
    try {
      // Only unsent posts: the account row is deleted.
      expect((await post(env, id, "disconnect")).status).toBe(303);
      expect(await getAccount(env.DB, id)).toBeNull();
      expect((await env.DB.prepare("SELECT id FROM hub_variants").all()).results).toEqual([{ id: "v3" }]);
      expect((await env.DB.prepare("SELECT id FROM hub_posts ORDER BY id").all()).results).toEqual([{ id: "p2" }]);
      expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM hub_post_automations").first()).toEqual({ n: 0 });

      // A published variant: the row stays as history, without a token.
      const id2 = await add(env, "default", "facebook", "Página", null);
      await ins("v5", "p5", id2, "published");
      await ins("v6", "p6", id2, "scheduled");
      expect((await post(env, id2, "disconnect")).status).toBe(303);
      expect(await getAccount(env.DB, id2)).toMatchObject({ status: "reconnect" });
      expect(await env.DB.prepare("SELECT token_sealed FROM hub_accounts WHERE id = ?").bind(id2).first()).toEqual({ token_sealed: null });
      expect((await env.DB.prepare("SELECT id FROM hub_variants WHERE account_id = ?").bind(id2).all()).results).toEqual([{ id: "v5" }]);
      expect(revoked).toBe(2);
      expect(await html(env)).toMatch(/Reconectar/);
    } finally {
      adapters.facebook!.disconnect = orig;
    }
  });

  it("disconnect without HUB_TOKEN_KEY just deletes", async () => {
    const env = makeEnv();
    const id = await add(env, "default", "linkedin", "Eu", null);
    delete (env as { HUB_TOKEN_KEY?: string }).HUB_TOKEN_KEY;
    expect((await post(env, id, "disconnect")).status).toBe(303);
    expect(await getAccount(env.DB, id)).toBeNull();
  });

  it("disconnect refuses the DM account", async () => {
    const env = makeEnv();
    const id = await withDm(env);
    expect((await post(env, id, "disconnect")).status).toBe(400);
    expect(await getAccount(env.DB, id)).not.toBeNull();
    expect((await post(env, "nope", "disconnect")).status).toBe(404);
  });

  it("move validates the brand", async () => {
    const env = makeEnv();
    const b = await saveWorkspace(env.DB, { name: "B", color: "#123456" }, 5);
    const id = await add(env, "default", "facebook", "Página", null);
    expect((await post(env, id, "move", { workspace: "nope" })).status).toBe(400);
    expect((await getAccount(env.DB, id))!.workspaceId).toBe("default");
    const res = await post(env, id, "move", { workspace: b });
    expect(res.status).toBe(303);
    expect((await getAccount(env.DB, id))!.workspaceId).toBe(b);
  });
});
