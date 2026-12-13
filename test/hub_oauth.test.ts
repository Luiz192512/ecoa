import { afterEach, describe, expect, it, vi } from "vitest";
import { makeD1 } from "./d1shim";
import { forgetTokensOf, listAccounts, loadTokens, saveWorkspace } from "../src/hub/accounts";
import { importKey } from "../src/hub/crypto";
import { adapters } from "../src/hub/net";
import { oauthCallback, oauthStart } from "../src/hub/oauth";
import type { HubEnv, NetworkAdapter } from "../src/hub/types";

const SECRET = btoa(String.fromCharCode(...new Uint8Array(32).fill(3)));
const ORIGIN = "https://ecoa.example";
const CODE = "AQ-secret-auth-code";
const makeEnv = (extra: Partial<HubEnv> = {}) =>
  ({ DB: makeD1(), HUB_TOKEN_KEY: SECRET, LINKEDIN_CLIENT_ID: "cid", LINKEDIN_CLIENT_SECRET: "csec", ...extra }) as unknown as HubEnv;

const start = (env: HubEnv, query: string) => oauthStart(env, new Request(`${ORIGIN}/admin/hub/oauth/linkedin/start${query}`), "linkedin");
const callback = (env: HubEnv, query: string, cookie?: string) =>
  oauthCallback(env, new Request(`${ORIGIN}/admin/hub/oauth/linkedin/callback?${query}`, { headers: cookie ? { Cookie: cookie } : {} }), "linkedin", 1000);
const loc = (r: Response) => r.headers.get("Location") ?? "";
const erro = (r: Response) => new URL(loc(r)).searchParams.get("erro");
const count = async (env: HubEnv) => (await listAccounts(env.DB)).length;

const original = adapters.linkedin!.exchange;
afterEach(() => {
  adapters.linkedin!.exchange = original;
  vi.restoreAllMocks();
});
function stubExchange(fn: NetworkAdapter["exchange"]) {
  adapters.linkedin!.exchange = vi.fn(fn);
  return adapters.linkedin!.exchange as ReturnType<typeof vi.fn>;
}

describe("oauthStart", () => {
  it("sets the HttpOnly state cookie and redirects to the network", async () => {
    const env = makeEnv();
    const ws = await saveWorkspace(env.DB, { name: "Lua", color: "#112233" }, 1);
    const r = await start(env, `?workspace=${ws}`);
    expect(r.status).toBe(303);
    const cookie = r.headers.get("Set-Cookie")!;
    const state = cookie.match(/^hub_oauth=([^;]+);/)![1];
    expect(state).toMatch(new RegExp(`^linkedin\\.${ws}\\.[0-9a-f]{32}$`));
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("Path=/admin/hub/oauth");
    const url = new URL(loc(r));
    expect(url.origin + url.pathname).toBe("https://www.linkedin.com/oauth/v2/authorization");
    expect(url.searchParams.get("state")).toBe(state);
    expect(url.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/admin/hub/oauth/linkedin/callback`);
  });

  it("defaults to the default workspace", async () => {
    const r = await start(makeEnv(), "");
    expect(r.headers.get("Set-Cookie")).toMatch(/^hub_oauth=linkedin\.default\./);
  });

  it("refuses an unknown or malformed workspace with 400", async () => {
    const env = makeEnv();
    expect((await start(env, "?workspace=nope")).status).toBe(400);
    expect((await start(env, "?workspace=a.b")).status).toBe(400);
    expect((await start(env, "?workspace=nope")).headers.get("Set-Cookie")).toBeNull();
  });

  it("redirects back with erro when the app isn't configured", async () => {
    const env = makeEnv({ LINKEDIN_CLIENT_ID: undefined });
    const r = await start(env, "?workspace=default");
    expect(r.status).toBe(303);
    expect(loc(r).startsWith(`${ORIGIN}/admin/hub/accounts?erro=`)).toBe(true);
    expect(erro(r)).toBe("config");
    expect(r.headers.get("Set-Cookie")).toBeNull();
    expect((await env.DB.prepare("SELECT kind, ref FROM errors").first())).toEqual({ kind: "hub-oauth", ref: "linkedin" });
  });
});

describe("oauthCallback", () => {
  const STATE = "linkedin.default.0123456789abcdef0123456789abcdef";

  it("refuses a missing cookie or a different state and stores nothing", async () => {
    const env = makeEnv();
    const spy = stubExchange(async () => ({ tokens: { access: "x", expiresAt: null }, accounts: [] }));
    for (const r of [
      await callback(env, `code=${CODE}&state=${STATE}`),
      await callback(env, `code=${CODE}&state=${STATE}`, `hub_oauth=${STATE.replace(/f$/, "e")}`),
      await callback(env, `code=${CODE}`, `hub_oauth=${STATE}`),
      // A state for another network, even with the matching cookie.
      await callback(env, `code=${CODE}&state=facebook.default.abc`, "hub_oauth=facebook.default.abc"),
    ]) {
      expect(erro(r)).toBe("expired");
      expect(r.headers.get("Set-Cookie")).toContain("Max-Age=0");
      expect(loc(r)).not.toContain(CODE);
    }
    expect(spy).not.toHaveBeenCalled();
    expect(await count(env)).toBe(0);
  });

  it("sends only error codes, never free text", async () => {
    const env = makeEnv();
    stubExchange(async () => ({ tokens: { access: "x", expiresAt: null }, accounts: [] }));
    expect(loc(await callback(env, `state=${STATE}`, `hub_oauth=${STATE}`))).toBe(`${ORIGIN}/admin/hub/accounts?erro=nocode`);
    expect(loc(await callback(env, `code=${CODE}&state=${STATE}`, `hub_oauth=${STATE}`))).toBe(`${ORIGIN}/admin/hub/accounts?erro=noaccounts`);
    const saved = adapters.linkedin;
    delete adapters.linkedin;
    try {
      expect(loc(await start(env, "?workspace=default"))).toBe(`${ORIGIN}/admin/hub/accounts?erro=network`);
    } finally {
      adapters.linkedin = saved;
    }
  });

  it("shows the network's cancel", async () => {
    const env = makeEnv();
    const spy = stubExchange(async () => ({ tokens: { access: "x", expiresAt: null }, accounts: [] }));
    const r = await callback(env, `error=user_cancelled_login&state=${STATE}`, `hub_oauth=${STATE}`);
    expect(erro(r)).toBe("cancelled");
    expect(r.headers.get("Set-Cookie")).toContain("Max-Age=0");
    expect(spy).not.toHaveBeenCalled();
  });

  it("stores the accounts in the state's workspace and redirects ?ok=N with the cookie cleared", async () => {
    const env = makeEnv();
    const ws = await saveWorkspace(env.DB, { name: "Lua", color: "#112233" }, 1);
    const state = `linkedin.${ws}.0123456789abcdef0123456789abcdef`;
    const login = { access: "tok-login", expiresAt: 5000 };
    const own = { access: "tok-own", expiresAt: 9000 };
    const spy = stubExchange(async () => ({
      tokens: login,
      accounts: [
        { network: "linkedin", externalId: "p1", name: "Marina", avatarUrl: null, scopes: ["w_member_social"], tokenExpiresAt: 5000 },
        { network: "linkedin", externalId: "o1", name: "Org", avatarUrl: null, scopes: [], tokenExpiresAt: 9000, tokens: own },
      ],
    }));
    const r = await callback(env, `code=${CODE}&state=${state}`, `other=1; hub_oauth=${state}`);
    expect(spy).toHaveBeenCalledWith(env, CODE, `${ORIGIN}/admin/hub/oauth/linkedin/callback`);
    expect(loc(r)).toBe(`${ORIGIN}/admin/hub/accounts?ok=2`);
    expect(r.headers.get("Set-Cookie")).toContain("hub_oauth=;");
    expect(r.headers.get("Set-Cookie")).toContain("Max-Age=0");
    const accounts = await listAccounts(env.DB, ws);
    expect(accounts.map((a) => a.externalId).sort()).toEqual(["o1", "p1"]);
    const key = await importKey(SECRET);
    const byExt = Object.fromEntries(await Promise.all(accounts.map(async (a) => [a.externalId, await loadTokens(env.DB, a.id, key)])));
    expect(byExt).toEqual({ p1: login, o1: own });
  });

  it("logs an adapter failure and shows only the generic message, never the code", async () => {
    const env = makeEnv();
    stubExchange(async () => {
      throw new Error("linkedin token exchange 500");
    });
    const r = await callback(env, `code=${CODE}&state=${STATE}`, `hub_oauth=${STATE}`);
    expect(erro(r)).toBe("failed");
    expect(loc(r)).not.toContain(CODE);
    expect(await r.text()).not.toContain(CODE);
    expect(r.headers.get("Set-Cookie")).toContain("Max-Age=0");
    const err = await env.DB.prepare("SELECT kind, ref, detail FROM errors").first<{ kind: string; ref: string; detail: string }>();
    expect(err).toMatchObject({ kind: "hub-oauth", ref: "linkedin" });
    expect(err!.detail).toContain("linkedin token exchange 500");
    expect(err!.detail).not.toContain(CODE);
    expect(await count(env)).toBe(0);
  });

  it("fails safe without HUB_TOKEN_KEY: nothing exchanged, nothing stored", async () => {
    const env = makeEnv({ HUB_TOKEN_KEY: undefined });
    const spy = stubExchange(async () => ({ tokens: { access: "x", expiresAt: null }, accounts: [] }));
    const r = await callback(env, `code=${CODE}&state=${STATE}`, `hub_oauth=${STATE}`);
    expect(erro(r)).toBe("failed");
    expect(spy).not.toHaveBeenCalled();
    expect(await count(env)).toBe(0);
  });
});

describe("removing the app", () => {
  it("erases the tokens of the accounts that person connected, and only those", async () => {
    const db = makeD1();
    const add = (id: string, who: string) =>
      db.prepare("INSERT INTO hub_accounts (id, workspace_id, network, external_id, name, token_sealed, created_at, updated_at, meta_user_id) VALUES (?1, 'default', 'facebook', ?1, ?1, 'x', 0, 0, ?2)").bind(id, who).run();
    await add("a", "111");
    await add("b", "999,222");
    await add("c", "1111");
    await forgetTokensOf(db, "111", 1);
    await forgetTokensOf(db, "222", 1);
    const { results } = await db.prepare("SELECT id FROM hub_accounts WHERE token_sealed IS NOT NULL").all();
    expect(results).toEqual([{ id: "c" }]);
  });
});
