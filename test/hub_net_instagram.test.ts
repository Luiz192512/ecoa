import { afterEach, describe, expect, it, vi } from "vitest";
import { instagram, SCOPES } from "../src/hub/net/instagram";
import type { HubEnv, TokenSet } from "../src/hub/types";

const env = { INSTAGRAM_APP_ID: "app1", INSTAGRAM_APP_SECRET: "sekret-xyz" } as unknown as HubEnv;
const REDIRECT = "https://ecoa.example/admin/hub/oauth/instagram/callback";
const DAY = 24 * 60 * 60 * 1000;

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function mockFetch(handler: (url: string, init?: RequestInit) => Response) {
  const f = vi.fn(async (input: string | URL | Request, init?: RequestInit) => handler(String(input), init));
  vi.stubGlobal("fetch", f);
  return f;
}

afterEach(() => vi.unstubAllGlobals());

describe("instagram.authUrl", () => {
  it("builds the Instagram Login consent URL with every scope", () => {
    const u = new URL(instagram.authUrl(env, "instagram.default.n1", REDIRECT));
    expect(u.origin + u.pathname).toBe("https://www.instagram.com/oauth/authorize");
    expect(u.searchParams.get("client_id")).toBe("app1");
    expect(u.searchParams.get("redirect_uri")).toBe(REDIRECT);
    expect(u.searchParams.get("response_type")).toBe("code");
    expect(u.searchParams.get("state")).toBe("instagram.default.n1");
    expect(u.searchParams.get("scope")?.split(",")).toEqual([
      "instagram_business_basic",
      "instagram_business_content_publish",
      "instagram_business_manage_insights",
      "instagram_business_manage_comments",
    ]);
  });

  it("throws a clear error when the app is not configured", () => {
    expect(() => instagram.authUrl({} as HubEnv, "s", REDIRECT)).toThrow(/INSTAGRAM_APP_ID and INSTAGRAM_APP_SECRET/);
  });
});

describe("instagram.exchange", () => {
  it("code -> short-lived -> long-lived -> /me, one account draft", async () => {
    const f = mockFetch((url, init) => {
      if (url === "https://api.instagram.com/oauth/access_token") {
        const b = init?.body as URLSearchParams;
        expect(init?.method).toBe("POST");
        expect(b.get("code")).toBe("the-code");
        expect(b.get("grant_type")).toBe("authorization_code");
        expect(b.get("redirect_uri")).toBe(REDIRECT);
        return reply({ data: [{ access_token: "short-tok", user_id: "999", permissions: "instagram_business_basic,instagram_business_content_publish" }] });
      }
      if (url.startsWith("https://graph.instagram.com/access_token?")) {
        const q = new URL(url).searchParams;
        expect(q.get("grant_type")).toBe("ig_exchange_token");
        expect(q.get("access_token")).toBe("short-tok");
        expect(q.get("client_secret")).toBe("sekret-xyz");
        return reply({ access_token: "long-tok", token_type: "bearer", expires_in: 5184000 });
      }
      if (url.includes("/me?fields=user_id,username,profile_picture_url")) {
        expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer long-tok");
        return reply({ user_id: "17841400000000001", username: "enz", profile_picture_url: "https://cdn/p.jpg" });
      }
      throw new Error(`unexpected ${url}`);
    });
    const before = Date.now();
    const { tokens, accounts } = await instagram.exchange(env, "the-code", REDIRECT);
    expect(f).toHaveBeenCalledTimes(3);
    expect(tokens.access).toBe("long-tok");
    expect(tokens.expiresAt).toBeGreaterThanOrEqual(before + 5184000 * 1000);
    expect(accounts).toEqual([
      {
        network: "instagram",
        externalId: "17841400000000001",
        name: "@enz",
        avatarUrl: "https://cdn/p.jpg",
        scopes: ["instagram_business_basic", "instagram_business_content_publish"],
        tokenExpiresAt: tokens.expiresAt,
      },
    ]);
  });

  it("never puts the code, secret or tokens in its errors", async () => {
    mockFetch((url) => {
      if (url.startsWith("https://api.instagram.com")) return reply({ access_token: "short-tok", user_id: 1 });
      return reply({ error: { message: "Bad token short-tok for app secret sekret-xyz", code: 190 } }, 400);
    });
    const err = await instagram.exchange(env, "the-code", REDIRECT).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/long-lived token: HTTP 400 code 190/);
    for (const s of ["short-tok", "sekret-xyz", "the-code"]) expect((err as Error).message).not.toContain(s);
  });

  it("keeps none of Meta's message text, even a token it did not get from us", async () => {
    mockFetch(() => reply({ error_message: "Invalid code, session IGQWRPa1ZAtokenLikeValue123 expired", code: 400 }, 400));
    const err = await instagram.exchange(env, "the-code", REDIRECT).catch((e: Error) => e);
    expect((err as Error).message).toBe("instagram code exchange: HTTP 400 code 400");
    expect((err as Error).message).not.toContain("IGQWRPa1ZAtokenLikeValue123");
  });
});

describe("instagram.refresh", () => {
  const now = Date.now();

  it("returns the same tokens without calling Meta when younger than 24 h", async () => {
    const f = mockFetch(() => reply({}));
    const t: TokenSet = { access: "tok-a", expiresAt: now + 59 * DAY, extra: { issuedAt: String(now - 60_000) } };
    expect(await instagram.refresh(env, t)).toBe(t);
    expect(f).not.toHaveBeenCalled();
  });

  it("returns null without calling Meta when already expired", async () => {
    const f = mockFetch(() => reply({}));
    expect(await instagram.refresh(env, { access: "tok-a", expiresAt: now - 1 })).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it("refreshes a token older than 24 h", async () => {
    mockFetch((url) => {
      const q = new URL(url).searchParams;
      expect(url.startsWith("https://graph.instagram.com/refresh_access_token?")).toBe(true);
      expect(q.get("grant_type")).toBe("ig_refresh_token");
      expect(q.get("access_token")).toBe("tok-a");
      return reply({ access_token: "tok-b", token_type: "bearer", expires_in: 5183944 });
    });
    const t: TokenSet = { access: "tok-a", expiresAt: now + 30 * DAY, extra: { issuedAt: String(now - 30 * DAY) } };
    const out = await instagram.refresh(env, t);
    expect(out?.access).toBe("tok-b");
    expect(out?.expiresAt).toBeGreaterThanOrEqual(now + 5183944 * 1000);
    expect(Number(out?.extra?.issuedAt)).toBeGreaterThanOrEqual(now);
  });

  it("derives the age from expiresAt when issuedAt is missing", async () => {
    const f = mockFetch(() => reply({ access_token: "tok-b", expires_in: 5183944 }));
    expect(await instagram.refresh(env, { access: "tok-a", expiresAt: now + 59.5 * DAY })).toEqual({ access: "tok-a", expiresAt: now + 59.5 * DAY });
    expect(f).not.toHaveBeenCalled();
    await instagram.refresh(env, { access: "tok-a", expiresAt: now + 50 * DAY });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("returns null when Meta answers code 190", async () => {
    mockFetch(() => reply({ error: { message: "Error validating access token", type: "OAuthException", code: 190 } }, 400));
    expect(await instagram.refresh(env, { access: "tok-a", expiresAt: now + 10 * DAY })).toBeNull();
  });

  it("throws on other failures without the token in the message", async () => {
    mockFetch(() => reply({ error: { message: "temporarily unavailable for tok-a", code: 2 } }, 500));
    const err = await instagram.refresh(env, { access: "tok-a", expiresAt: now + 10 * DAY }).catch((e: Error) => e);
    expect((err as Error).message).toMatch(/refresh: HTTP 500 code 2/);
    expect((err as Error).message).not.toContain("tok-a");
  });
});

describe("instagram.disconnect and later phases", () => {
  it("disconnect resolves without any network call", async () => {
    const f = mockFetch(() => reply({}));
    await expect(instagram.disconnect(env, { access: "tok-a", expiresAt: null })).resolves.toBeUndefined();
    expect(f).not.toHaveBeenCalled();
  });

  it("publish, status and insights are not implemented yet", () => {
    expect(() => instagram.publish(env, {} as never, [], { access: "x", expiresAt: null })).toThrow(/not implemented yet/);
    expect(() => instagram.status(env, "r", { access: "x", expiresAt: null })).toThrow(/not implemented yet/);
    expect(() => instagram.insights(env, {} as never, { access: "x", expiresAt: null }, 0)).toThrow(/not implemented yet/);
    expect(SCOPES).toHaveLength(4);
  });
});
