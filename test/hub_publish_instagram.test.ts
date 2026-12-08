import { afterEach, describe, expect, it, vi } from "vitest";
import { instagram } from "../src/hub/net/instagram";
import type { HubEnv, MediaUrl, PostVariant, TokenSet } from "../src/hub/types";

const env = {} as HubEnv;
const IG: TokenSet = { access: "IGtok-secret", expiresAt: null };
const FB: TokenSet = { access: "EAAtok-secret", expiresAt: null, extra: { pageId: "555" } };

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
type Call = { url: string; method: string; form: Record<string, string>; auth: string | null };

function mockFetch(handler: (c: Call) => Response) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const c: Call = {
        url: String(input),
        method: init?.method ?? "GET",
        form: init?.body instanceof URLSearchParams ? Object.fromEntries(init.body) : {},
        auth: new Headers(init?.headers).get("Authorization"),
      };
      calls.push(c);
      return handler(c);
    }),
  );
  return calls;
}
afterEach(() => vi.unstubAllGlobals());

const variant = (caption: string, options: Record<string, unknown> = {}): PostVariant => ({ id: "v1", postId: "p1", accountId: "a1", caption, mediaKeys: [], options });
const img = (n: number): MediaUrl => ({ key: `k${n}`, mime: "image/jpeg", bytes: 1, url: `https://ecoa.example/m/k${n}?s=x`, expiresAt: 0 });
const vid = (n: number): MediaUrl => ({ key: `v${n}`, mime: "video/mp4", bytes: 1, url: `https://ecoa.example/m/v${n}?s=x`, expiresAt: 0 });

describe("instagram.publish", () => {
  it("single image on an Instagram Login token: one container on graph.instagram.com/me, no media_publish", async () => {
    const calls = mockFetch(() => reply({ id: "111" }));
    const r = await instagram.publish(env, variant("oi"), [img(1)], IG);
    expect(r).toEqual({ ok: "pending", remoteRef: "c:me:111" });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://graph.instagram.com/v26.0/me/media");
    expect(calls[0].method).toBe("POST");
    expect(calls[0].auth).toBe("Bearer IGtok-secret");
    expect(calls[0].form).toEqual({ image_url: img(1).url, caption: "oi" });
  });

  it("a video is a REELS; a Facebook token goes to graph.facebook.com with the Page's Instagram id", async () => {
    const calls = mockFetch((c) => (c.url.includes("/555?") ? reply({ instagram_business_account: { id: "1784" }, id: "555" }) : reply({ id: "222" })));
    const r = await instagram.publish(env, variant("reel"), [vid(1)], FB);
    expect(r).toEqual({ ok: "pending", remoteRef: "c:1784:222" });
    expect(calls[0].url).toBe("https://graph.facebook.com/v26.0/555?fields=instagram_business_account");
    expect(calls[1].url).toBe("https://graph.facebook.com/v26.0/1784/media");
    expect(calls[1].form).toEqual({ video_url: vid(1).url, media_type: "REELS", caption: "reel" });
  });

  it("story: STORIES, no caption, image or video", async () => {
    const calls = mockFetch(() => reply({ id: "333" }));
    await instagram.publish(env, variant("ignored", { kind: "story" }), [img(1)], IG);
    await instagram.publish(env, variant("ignored", { kind: "story" }), [vid(1)], IG);
    expect(calls[0].form).toEqual({ image_url: img(1).url, media_type: "STORIES" });
    expect(calls[1].form).toEqual({ video_url: vid(1).url, media_type: "STORIES" });
  });

  it("carousel: children with is_carousel_item, then a CAROUSEL parent with the caption", async () => {
    let n = 0;
    const calls = mockFetch(() => reply({ id: String(++n) }));
    const r = await instagram.publish(env, variant("varias"), [img(1), vid(2)], IG);
    expect(r).toEqual({ ok: "pending", remoteRef: "c:me:3" });
    expect(calls[0].form).toEqual({ image_url: img(1).url, is_carousel_item: "true" });
    expect(calls[1].form).toEqual({ video_url: vid(2).url, media_type: "VIDEO", is_carousel_item: "true" });
    expect(calls[2].form).toEqual({ media_type: "CAROUSEL", children: "1,2", caption: "varias" });
  });

  it("maps errors without echoing tokens or URLs", async () => {
    const cases: [Response, boolean, RegExp][] = [
      [reply({ error: { code: 190, message: "bad token IGtok-secret" } }, 400), false, /Reconectar a conta/],
      [reply({ error: { code: 4 } }, 400), true, /Limite/],
      [reply({ error: { code: 17 } }, 400), true, /Limite/],
      [reply({ error: { code: 32 } }, 400), true, /Limite/],
      [reply({ error: { code: 613 } }, 400), true, /Limite/],
      [reply({}, 503), true, /instável/],
      [reply({ error: { code: 100 } }, 400), false, /código 100/],
    ];
    for (const [res, retryable, msg] of cases) {
      mockFetch(() => res);
      const r = await instagram.publish(env, variant("x"), [img(1)], IG);
      expect(r).toMatchObject({ ok: false, retryable });
      if (r.ok === false) {
        expect(r.error).toMatch(msg);
        expect(r.error).not.toMatch(/tok-secret|https?:/);
      }
    }
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("network down"))));
    expect(await instagram.publish(env, variant("x"), [img(1)], IG)).toMatchObject({ ok: false, retryable: true });
  });

  it("a Facebook token without a known Page asks to reconnect", async () => {
    const calls = mockFetch(() => reply({ id: "1" }));
    const r = await instagram.publish(env, variant("x"), [img(1)], { access: "EAAx", expiresAt: null });
    expect(r).toMatchObject({ ok: false, retryable: false, error: expect.stringMatching(/Reconectar a conta/) });
    expect(calls).toHaveLength(0);
  });
});

describe("instagram.status", () => {
  it("pending -> finished -> published with the permalink", async () => {
    let code = "IN_PROGRESS";
    const calls = mockFetch((c) => {
      if (c.url.includes("/222?fields=status_code")) return reply({ status_code: code });
      if (c.url.endsWith("/1784/media_publish")) return reply({ id: "9001" });
      if (c.url.includes("/9001?fields=permalink")) return reply({ permalink: "https://www.instagram.com/p/abc/" });
      return reply({}, 404);
    });
    expect(await instagram.status(env, "c:1784:222", FB)).toEqual({ ok: "pending", remoteRef: "c:1784:222" });
    code = "FINISHED";
    expect(await instagram.status(env, "c:1784:222", FB)).toEqual({ ok: true, externalId: "9001", url: "https://www.instagram.com/p/abc/" });
    const pub = calls.find((c) => c.url.endsWith("/media_publish"))!;
    expect(pub.url).toBe("https://graph.facebook.com/v26.0/1784/media_publish");
    expect(pub.form).toEqual({ creation_id: "222" });
  });

  it("Instagram Login token publishes on /me", async () => {
    const calls = mockFetch((c) => (c.url.includes("status_code") ? reply({ status_code: "FINISHED" }) : c.url.includes("permalink") ? reply({}) : reply({ id: "77" })));
    expect(await instagram.status(env, "c:me:111", IG)).toEqual({ ok: true, externalId: "77" });
    expect(calls[1].url).toBe("https://graph.instagram.com/v26.0/me/media_publish");
  });

  it("never publishes twice: an already published container is not published again", async () => {
    const calls = mockFetch(() => reply({ status_code: "PUBLISHED" }));
    const r = await instagram.status(env, "c:me:111", IG);
    expect(r).toMatchObject({ ok: false, retryable: false, error: expect.stringMatching(/já foi publicado/) });
    expect(calls.some((c) => c.url.includes("media_publish"))).toBe(false);
  });

  it("media_publish refused because it already went through: no retry", async () => {
    let published = false;
    mockFetch((c) => {
      if (c.url.endsWith("/media_publish")) {
        published = true;
        return reply({ error: { code: 9007 } }, 400);
      }
      return reply({ status_code: published ? "PUBLISHED" : "FINISHED" });
    });
    expect(await instagram.status(env, "c:me:111", IG)).toMatchObject({ ok: false, retryable: false, error: expect.stringMatching(/já foi publicado/) });
  });

  it("ERROR and EXPIRED containers fail without retry; bad refs too", async () => {
    mockFetch(() => reply({ status_code: "ERROR", status: "Error: Media upload has failed with error code 2207026" }));
    expect(await instagram.status(env, "c:me:111", IG)).toEqual({ ok: false, retryable: false, error: expect.stringMatching(/código 2207026/) });
    mockFetch(() => reply({ status_code: "EXPIRED" }));
    expect(await instagram.status(env, "c:me:111", IG)).toMatchObject({ ok: false, retryable: false, error: expect.stringMatching(/expirou/) });
    expect(await instagram.status(env, "garbage", IG)).toMatchObject({ ok: false, retryable: false });
  });

  it("a rate limit while polling is retryable", async () => {
    mockFetch(() => reply({ error: { code: 4 } }, 400));
    expect(await instagram.status(env, "c:me:111", IG)).toMatchObject({ ok: false, retryable: true });
  });
});
