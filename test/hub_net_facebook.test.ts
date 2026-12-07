import { afterEach, describe, expect, it, vi } from "vitest";
import { facebook } from "../src/hub/net/facebook";
import type { HubEnv } from "../src/hub/types";

const env = { META_IG_APP_ID: "app1", META_APP_SECRET: "sec1", META_HUB_LOGIN_CONFIG_ID: "cfg1" } as unknown as HubEnv;
const REDIRECT = "https://x/admin/hub/oauth/facebook/callback";
const SHORT = "EAAshortSECRET";
const LONG = "EAAlongSECRET";

type Route = (url: URL, init?: RequestInit) => unknown;
function stub(routes: Record<string, Route>) {
  const calls: { url: URL; init?: RequestInit }[] = [];
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    calls.push({ url, init });
    const route = routes[url.pathname.replace("/v26.0", "")];
    if (!route) throw new Error(`unexpected ${url.pathname}`);
    const body = route(url, init);
    const status = (body as { error?: unknown }).error ? 400 : 200;
    return new Response(JSON.stringify(body), { status });
  });
  return calls;
}
const metaError = (code: number) => ({ error: { message: `Invalid token ${LONG}`, code } });

afterEach(() => vi.unstubAllGlobals());

describe("facebook adapter", () => {
  it("builds the Facebook Login for Business dialog URL", () => {
    const url = new URL(facebook.authUrl(env, "facebook.default.n1", REDIRECT));
    expect(url.origin + url.pathname).toBe("https://www.facebook.com/dialog/oauth");
    expect(Object.fromEntries(url.searchParams)).toEqual({ client_id: "app1", config_id: "cfg1", redirect_uri: REDIRECT, response_type: "code", state: "facebook.default.n1" });
  });

  it("throws a clear error when the app or the configuration is missing", () => {
    expect(() => facebook.authUrl({ ...env, META_HUB_LOGIN_CONFIG_ID: undefined } as HubEnv, "s", REDIRECT)).toThrow("META_HUB_LOGIN_CONFIG_ID");
    expect(() => facebook.authUrl({ ...env, META_IG_APP_ID: "" } as HubEnv, "s", REDIRECT)).toThrow("META_IG_APP_ID");
  });

  it("exchanges the code for every Page and its linked Instagram account", async () => {
    const before = Date.now();
    const calls = stub({
      "/oauth/access_token": (u) =>
        u.searchParams.get("grant_type") === "fb_exchange_token"
          ? (expect(u.searchParams.get("fb_exchange_token")).toBe(SHORT), { access_token: LONG, expires_in: 5184000 })
          : (expect(u.searchParams.get("code")).toBe("c0de"), expect(u.searchParams.get("redirect_uri")).toBe(REDIRECT), { access_token: SHORT, expires_in: 3600 }),
      "/me/permissions": () => ({ data: [{ permission: "pages_manage_posts", status: "granted" }, { permission: "read_insights", status: "declined" }] }),
      "/me/accounts": () => ({
        data: [
          { id: "p1", name: "Page One", access_token: "PT1", picture: { data: { url: "https://pic/p1" } }, instagram_business_account: { id: "ig1", username: "one", profile_picture_url: "https://pic/ig1" } },
          { id: "p2", name: "Page Two", access_token: "PT2" },
        ],
      }),
    });
    const { tokens, accounts } = await facebook.exchange(env, "c0de", REDIRECT);
    expect(tokens.access).toBe(LONG);
    expect(tokens.expiresAt).toBeGreaterThanOrEqual(before + 5184000 * 1000);
    expect(accounts).toEqual([
      { network: "facebook", externalId: "p1", name: "Page One", avatarUrl: "https://pic/p1", scopes: ["pages_manage_posts"], tokenExpiresAt: null, tokens: { access: "PT1", expiresAt: null } },
      { network: "instagram", externalId: "ig1", name: "one", avatarUrl: "https://pic/ig1", scopes: ["pages_manage_posts"], tokenExpiresAt: null, tokens: { access: "PT1", expiresAt: null, extra: { pageId: "p1" } } },
      { network: "facebook", externalId: "p2", name: "Page Two", avatarUrl: null, scopes: ["pages_manage_posts"], tokenExpiresAt: null, tokens: { access: "PT2", expiresAt: null } },
    ]);
    // The user token goes in the header on Graph reads, never in their URL.
    const pagesCall = calls.find((c) => c.url.pathname.endsWith("/me/accounts"))!;
    expect(pagesCall.url.search).not.toContain(LONG);
    expect((pagesCall.init?.headers as Record<string, string>).Authorization).toBe(`Bearer ${LONG}`);
  });

  it("follows paging.next only on graph.facebook.com, so the token never leaves to another origin", async () => {
    let page = 0;
    const calls = stub({
      "/oauth/access_token": (u) => (u.searchParams.get("grant_type") === "fb_exchange_token" ? { access_token: LONG } : { access_token: SHORT }),
      "/me/permissions": () => ({ data: [] }),
      "/me/accounts": () =>
        ++page === 1
          ? { data: [{ id: "p1", access_token: "PT1" }], paging: { next: "https://graph.facebook.com/v26.0/me/accounts?after=a1" } }
          : { data: [{ id: "p2", access_token: "PT2" }], paging: { next: "https://evil.example/v26.0/me/accounts?after=a2" } },
    });
    const { accounts } = await facebook.exchange(env, "c0de", REDIRECT);
    expect(accounts.map((a) => a.externalId)).toEqual(["p1", "p2"]);
    expect(calls.filter((c) => c.url.pathname.endsWith("/me/accounts"))).toHaveLength(2);
    expect(calls.every((c) => c.url.origin === "https://graph.facebook.com")).toBe(true);

    for (const next of ["not a url", "http://graph.facebook.com/v26.0/me/accounts"]) {
      const more = stub({
        "/oauth/access_token": () => ({ access_token: LONG }),
        "/me/permissions": () => ({ data: [] }),
        "/me/accounts": () => ({ data: [], paging: { next } }),
      });
      await facebook.exchange(env, "c0de", REDIRECT);
      expect(more.filter((c) => c.url.pathname.endsWith("/me/accounts"))).toHaveLength(1);
    }
  });

  it("fails the exchange without leaking the code or tokens", async () => {
    stub({ "/oauth/access_token": () => ({ error: { message: `bad code c0de ${SHORT}`, code: 100 } }) });
    const err = await facebook.exchange(env, "c0de", REDIRECT).catch((e: Error) => e);
    expect((err as Error).message).toBe("meta exchange failed: code 100");
    expect((err as Error).message).not.toMatch(/c0de|SECRET/);
  });

  it("refresh keeps page tokens, re-exchanges a user token and asks to reconnect on code 190", async () => {
    const page = { access: "PT1", expiresAt: null };
    expect(await facebook.refresh(env, page)).toBe(page);
    expect(await facebook.refresh(env, { access: LONG, expiresAt: Date.now() - 1 })).toBeNull();

    stub({ "/oauth/access_token": () => ({ access_token: "EAAnew", expires_in: 100 }) });
    expect((await facebook.refresh(env, { access: LONG, expiresAt: Date.now() + 60_000 }))!.access).toBe("EAAnew");

    stub({ "/oauth/access_token": () => metaError(190) });
    expect(await facebook.refresh(env, { access: LONG, expiresAt: Date.now() + 60_000 })).toBeNull();

    stub({ "/oauth/access_token": () => metaError(2) });
    const err = await facebook.refresh(env, { access: LONG, expiresAt: Date.now() + 60_000 }).catch((e: Error) => e);
    expect((err as Error).message).toBe("meta long-lived token failed: code 2");
    expect((err as Error).message).not.toContain(LONG);
  });

  it("disconnect swallows Meta refusals but not network errors", async () => {
    const calls = stub({ "/me/permissions": () => metaError(190) });
    await expect(facebook.disconnect(env, { access: "PT1", expiresAt: null })).resolves.toBeUndefined();
    expect(calls[0].init?.method).toBe("DELETE");
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("network down");
    });
    await expect(facebook.disconnect(env, { access: "PT1", expiresAt: null })).rejects.toThrow("network down");
  });
});
