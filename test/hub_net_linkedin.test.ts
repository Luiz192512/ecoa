import { afterEach, describe, expect, it, vi } from "vitest";
import { linkedin } from "../src/hub/net/linkedin";
import type { HubEnv } from "../src/hub/types";

const env = { LINKEDIN_CLIENT_ID: "cid", LINKEDIN_CLIENT_SECRET: "csecret-xyz" } as HubEnv;
const REDIRECT = "https://ecoa.example.workers.dev/admin/hub/oauth/linkedin/callback";
const ACCESS = "AQV-access-token-secret";
const REFRESH = "AQW-refresh-token-secret";
const DAY = 86_400_000;

type Call = { url: string; init?: RequestInit };
function mockFetch(handler: (url: string, init?: RequestInit) => Response): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return handler(url, init);
    }),
  );
  return calls;
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const form = (c: Call) => new URLSearchParams(String(c.init?.body));

afterEach(() => vi.unstubAllGlobals());

describe("linkedin.authUrl", () => {
  it("builds the authorization URL with every param and the three scopes", () => {
    const u = new URL(linkedin.authUrl(env, "st4te", REDIRECT));
    expect(u.origin + u.pathname).toBe("https://www.linkedin.com/oauth/v2/authorization");
    expect(u.searchParams.get("response_type")).toBe("code");
    expect(u.searchParams.get("client_id")).toBe("cid");
    expect(u.searchParams.get("redirect_uri")).toBe(REDIRECT);
    expect(u.searchParams.get("state")).toBe("st4te");
    expect(u.searchParams.get("scope")).toBe("openid profile w_member_social");
    expect(u.toString()).not.toContain("csecret");
  });

  it("throws a clear error when env is missing", () => {
    expect(() => linkedin.authUrl({} as HubEnv, "s", REDIRECT)).toThrow(/LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET/);
    expect(() => linkedin.authUrl({ LINKEDIN_CLIENT_ID: "cid" } as HubEnv, "s", REDIRECT)).toThrow(/not configured/);
  });
});

describe("linkedin.exchange", () => {
  it("swaps the code for tokens and returns the person account", async () => {
    const before = Date.now();
    const calls = mockFetch((url) =>
      url.startsWith("https://www.linkedin.com/oauth/v2/accessToken")
        ? json({ access_token: ACCESS, expires_in: 5_184_000, scope: "openid,profile,w_member_social" })
        : json({ sub: "782bbtaQ", name: "Test Member", picture: "https://media.licdn.com/p.jpg" }),
    );
    const { tokens, accounts } = await linkedin.exchange(env, "the-code", REDIRECT);

    expect(calls[0].url).toBe("https://www.linkedin.com/oauth/v2/accessToken");
    expect(calls[0].init?.method).toBe("POST");
    expect(new Headers(calls[0].init?.headers).get("content-type")).toBe("application/x-www-form-urlencoded");
    expect(Object.fromEntries(form(calls[0]))).toEqual({
      grant_type: "authorization_code",
      code: "the-code",
      client_id: "cid",
      client_secret: "csecret-xyz",
      redirect_uri: REDIRECT,
    });
    expect(calls[1].url).toBe("https://api.linkedin.com/v2/userinfo");
    expect(new Headers(calls[1].init?.headers).get("authorization")).toBe(`Bearer ${ACCESS}`);

    expect(tokens.access).toBe(ACCESS);
    expect(tokens.refresh).toBeUndefined();
    expect(tokens.expiresAt! - before).toBeGreaterThanOrEqual(60 * DAY);
    expect(tokens.expiresAt! - before).toBeLessThan(60 * DAY + 5000);
    expect(accounts).toEqual([
      {
        network: "linkedin",
        externalId: "urn:li:person:782bbtaQ",
        name: "Test Member",
        avatarUrl: "https://media.licdn.com/p.jpg",
        scopes: ["openid", "profile", "w_member_social"],
        tokenExpiresAt: tokens.expiresAt,
      },
    ]);
  });

  it("keeps a refresh token when LinkedIn returns one", async () => {
    mockFetch((url) =>
      url.includes("accessToken")
        ? json({ access_token: ACCESS, expires_in: 5_184_000, refresh_token: REFRESH, refresh_token_expires_in: 31_536_000, scope: "openid profile w_member_social" })
        : json({ sub: "abc" }),
    );
    const { tokens, accounts } = await linkedin.exchange(env, "c", REDIRECT);
    expect(tokens.refresh).toBe(REFRESH);
    expect(tokens.refreshExpiresAt! - Date.now()).toBeGreaterThan(364 * DAY);
    expect(accounts[0].avatarUrl).toBeNull();
  });

  it("never puts the code, token or secret in an error message", async () => {
    mockFetch(() => json({ error: "invalid_request", error_description: `bad the-code ${ACCESS} csecret-xyz` }, 400));
    const err = await linkedin.exchange(env, "the-code", REDIRECT).catch((e: Error) => e);
    expect(String(err)).toMatch(/token exchange failed: HTTP 400 invalid_request/);
    for (const s of ["the-code", ACCESS, "csecret-xyz"]) expect(String(err)).not.toContain(s);

    mockFetch((url) => (url.includes("accessToken") ? json({ access_token: ACCESS, expires_in: 10 }) : json({ message: ACCESS }, 401)));
    const err2 = await linkedin.exchange(env, "the-code", REDIRECT).catch((e: Error) => e);
    expect(String(err2)).toMatch(/userinfo failed: HTTP 401/);
    expect(String(err2)).not.toContain(ACCESS);
  });

  it("fails with a clean message when a 200 carries an HTML body", async () => {
    const html = new Response(`<html><body>proxy page ${ACCESS}</body></html>`, { status: 200, headers: { "content-type": "text/html" } });
    mockFetch(() => html.clone());
    const err = await linkedin.exchange(env, "the-code", REDIRECT).catch((e: Error) => e);
    expect(String(err)).toBe("Error: LinkedIn token response has no access_token");
    mockFetch((url) => (url.includes("accessToken") ? json({ access_token: ACCESS, expires_in: 10 }) : html.clone()));
    const err2 = await linkedin.exchange(env, "the-code", REDIRECT).catch((e: Error) => e);
    expect(String(err2)).toBe("Error: LinkedIn userinfo has no sub");
    mockFetch(() => html.clone());
    const err3 = await linkedin.refresh(env, { access: ACCESS, refresh: REFRESH, expiresAt: null }).catch((e: Error) => e);
    expect(String(err3)).toBe("Error: LinkedIn token response has no access_token");
  });
});

describe("linkedin.refresh", () => {
  it("returns null without a refresh token, without calling LinkedIn", async () => {
    const calls = mockFetch(() => json({}));
    expect(await linkedin.refresh(env, { access: ACCESS, expiresAt: Date.now() + DAY })).toBeNull();
    expect(await linkedin.refresh(env, { access: ACCESS, refresh: REFRESH, refreshExpiresAt: Date.now() - 1, expiresAt: null })).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it("uses the refresh token grant and keeps the refresh token", async () => {
    const calls = mockFetch(() => json({ access_token: "AQV-new", expires_in: 5_184_000 }));
    const exp = Date.now() + 300 * DAY;
    const t = await linkedin.refresh(env, { access: ACCESS, refresh: REFRESH, refreshExpiresAt: exp, expiresAt: Date.now() });
    expect(Object.fromEntries(form(calls[0]))).toEqual({ grant_type: "refresh_token", refresh_token: REFRESH, client_id: "cid", client_secret: "csecret-xyz" });
    expect(t).toMatchObject({ access: "AQV-new", refresh: REFRESH, refreshExpiresAt: exp });
  });

  it("returns null when LinkedIn rejects the refresh token, throws a clean error on 5xx", async () => {
    mockFetch(() => json({ error: "invalid_request" }, 400));
    expect(await linkedin.refresh(env, { access: ACCESS, refresh: REFRESH, expiresAt: null })).toBeNull();
    mockFetch(() => json({ error: "server_error", error_description: REFRESH }, 503));
    const err = await linkedin.refresh(env, { access: ACCESS, refresh: REFRESH, expiresAt: null }).catch((e: Error) => e);
    expect(String(err)).toMatch(/HTTP 503 server_error/);
    for (const s of [REFRESH, ACCESS, "csecret-xyz"]) expect(String(err)).not.toContain(s);
  });
});

describe("linkedin other methods", () => {
  it("disconnect resolves without a network call", async () => {
    const calls = mockFetch(() => json({}));
    await expect(linkedin.disconnect(env, { access: ACCESS, expiresAt: null })).resolves.toBeUndefined();
    expect(calls).toHaveLength(0);
  });

  it("publish, status and insights are not implemented yet", async () => {
    const t = { access: ACCESS, expiresAt: null };
    await expect(linkedin.publish(env, {} as never, [], t)).rejects.toThrow(/not implemented yet/);
    await expect(linkedin.status(env, "r", t)).rejects.toThrow(/not implemented yet/);
    await expect(linkedin.insights(env, {} as never, t, 0)).rejects.toThrow(/not implemented yet/);
  });
});
