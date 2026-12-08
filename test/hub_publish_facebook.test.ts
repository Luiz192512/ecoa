import { afterEach, describe, expect, it, vi } from "vitest";
import { facebook } from "../src/hub/net/facebook";
import type { HubEnv, MediaUrl, PostVariant, TokenSet } from "../src/hub/types";

const env = {} as HubEnv;
const PT = "PAGEtokenSECRET";
const tokens: TokenSet = { access: PT, expiresAt: null };
const variant = (options: Record<string, unknown> = {}): PostVariant => ({ id: "v1", postId: "p1", accountId: "a1", caption: "Oi mundo", mediaKeys: [], options });
const img = (n: number): MediaUrl => ({ key: `k${n}`, mime: "image/jpeg", bytes: 10, url: `https://media.example/k${n}?sig=SIGNED`, expiresAt: 0 });
const vid: MediaUrl = { key: "kv", mime: "video/mp4", bytes: 10, url: "https://media.example/kv?sig=SIGNED", expiresAt: 0 };

type Call = { url: URL; method: string; form: URLSearchParams; headers: Record<string, string> };
type Route = (c: Call) => unknown;
function stub(routes: Record<string, Route>) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    const c: Call = { url, method: init?.method ?? "GET", form: new URLSearchParams((init?.body as URLSearchParams | undefined)?.toString() ?? ""), headers: (init?.headers ?? {}) as Record<string, string> };
    calls.push(c);
    const key = `${c.method} ${url.origin === "https://graph.facebook.com" ? "" : url.origin}${url.pathname.replace("/v26.0", "")}`;
    const route = routes[key];
    if (!route) throw new Error(`unexpected ${key}`);
    const body = route(c) as { error?: unknown; status?: number };
    return new Response(JSON.stringify(body), { status: typeof body.status === "number" ? body.status : body.error ? 400 : 200 });
  });
  return calls;
}
const metaError = (code: number) => ({ error: { message: `bad ${PT} https://media.example/k1?sig=SIGNED`, code } });

afterEach(() => vi.unstubAllGlobals());

describe("facebook publish", () => {
  it("text: finds the Page through /me and posts to /feed with the page token", async () => {
    const calls = stub({
      "GET /me": () => ({ id: "PAGE" }),
      "POST /PAGE/feed": (c) => (expect(c.form.get("message")).toBe("Oi mundo"), { id: "PAGE_1" }),
      "GET /PAGE_1": () => ({ permalink_url: "https://www.facebook.com/PAGE/posts/1" }),
    });
    expect(await facebook.publish(env, variant(), [], tokens)).toEqual({ ok: true, externalId: "PAGE_1", url: "https://www.facebook.com/PAGE/posts/1" });
    expect(calls.every((c) => c.headers.Authorization === `Bearer ${PT}` && !c.url.search.includes(PT))).toBe(true);
  });

  it("one photo: /photos with url and caption, page id from tokens.extra, plain link when permalink fails", async () => {
    const calls = stub({
      "POST /P9/photos": (c) => (expect(c.form.get("url")).toBe(img(1).url), expect(c.form.get("caption")).toBe("Oi mundo"), { id: "ph1", post_id: "P9_2" }),
      "GET /P9_2": () => metaError(1),
    });
    expect(await facebook.publish(env, variant(), [img(1)], { ...tokens, extra: { pageId: "P9" } })).toEqual({ ok: true, externalId: "P9_2", url: "https://www.facebook.com/P9_2" });
    expect(calls.some((c) => c.url.pathname.endsWith("/me"))).toBe(false);
  });

  it("several photos: unpublished uploads, then /feed with attached_media", async () => {
    let n = 0;
    const calls = stub({
      "GET /me": () => ({ id: "PAGE" }),
      "POST /PAGE/photos": (c) => (expect(c.form.get("published")).toBe("false"), { id: `ph${++n}` }),
      "POST /PAGE/feed": (c) => {
        expect(c.form.get("attached_media[0]")).toBe('{"media_fbid":"ph1"}');
        expect(c.form.get("attached_media[1]")).toBe('{"media_fbid":"ph2"}');
        expect(c.form.get("message")).toBe("Oi mundo");
        return { id: "PAGE_3" };
      },
      "GET /PAGE_3": () => ({ permalink_url: "https://www.facebook.com/PAGE/posts/3" }),
    });
    const r = await facebook.publish(env, variant(), [img(1), img(2)], tokens);
    expect(r).toMatchObject({ ok: true, externalId: "PAGE_3" });
    expect(calls.filter((c) => c.url.pathname.endsWith("/feed"))).toHaveLength(1);
  });

  it("video: pending, then status polls until ready without posting again", async () => {
    let state = "processing";
    const calls = stub({
      "GET /me": () => ({ id: "PAGE" }),
      "POST /PAGE/videos": (c) => (expect(c.form.get("file_url")).toBe(vid.url), expect(c.form.get("description")).toBe("Oi mundo"), { id: "777" }),
      "GET /777": () => ({ status: { video_status: state }, permalink_url: "/PAGE/videos/777/", post_id: "PAGE_777" }),
    });
    const r = await facebook.publish(env, variant(), [vid], tokens);
    expect(r).toEqual({ ok: "pending", remoteRef: "video:777" });
    expect(await facebook.status(env, "video:777", tokens)).toEqual(r);
    state = "ready";
    expect(await facebook.status(env, "video:777", tokens)).toEqual({ ok: true, externalId: "PAGE_777", url: "https://www.facebook.com/PAGE/videos/777/" });
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);

    state = "error";
    expect(await facebook.status(env, "video:777", tokens)).toMatchObject({ ok: false, retryable: false });
    expect(await facebook.status(env, "garbage", tokens)).toMatchObject({ ok: false, retryable: false });
  });

  it("reel: start, rupload with file_url, finish; status waits for the publishing phase", async () => {
    let publishing = "not_started";
    const calls = stub({
      "GET /me": () => ({ id: "PAGE" }),
      "POST /PAGE/video_reels": (c) =>
        c.form.get("upload_phase") === "start"
          ? { video_id: "888" }
          : (expect(c.form.get("video_state")).toBe("PUBLISHED"), expect(c.form.get("description")).toBe("Oi mundo"), { success: true }),
      "POST https://rupload.facebook.com/video-upload/888": (c) => (expect(c.headers.file_url).toBe(vid.url), expect(c.headers.Authorization).toBe(`OAuth ${PT}`), { success: true }),
      "GET /888": () => ({ status: { video_status: "ready", publishing_phase: { status: publishing } } }),
    });
    expect(await facebook.publish(env, variant({ kind: "reel" }), [vid], tokens)).toEqual({ ok: "pending", remoteRef: "reel:888" });
    expect(calls.map((c) => c.form.get("upload_phase")).filter(Boolean)).toEqual(["start", "finish"]);
    expect(await facebook.status(env, "reel:888", tokens)).toEqual({ ok: "pending", remoteRef: "reel:888" });
    publishing = "complete";
    expect(await facebook.status(env, "reel:888", tokens)).toEqual({ ok: true, externalId: "888", url: "https://www.facebook.com/888" });
  });

  it("maps errors: rate limits and 5xx retry, 190 and permissions ask to reconnect, nothing leaks", async () => {
    const cases: [unknown, boolean, RegExp][] = [
      [metaError(4), true, /código 4/],
      [metaError(613), true, /código 613/],
      [metaError(190), false, /Reconectar a conta/],
      [metaError(200), false, /Reconectar a conta/],
      [metaError(100), false, /código 100/],
    ];
    for (const [body, retryable, msg] of cases) {
      stub({ "GET /me": () => ({ id: "PAGE" }), "POST /PAGE/feed": () => body });
      const r = await facebook.publish(env, variant(), [], tokens);
      expect(r).toMatchObject({ ok: false, retryable });
      const error = (r as { error: string }).error;
      expect(error).toMatch(msg);
      expect(error).not.toMatch(/SECRET|SIGNED|media\.example/);
    }
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("network down");
    });
    expect(await facebook.status(env, "video:1", tokens)).toMatchObject({ ok: false, retryable: true });
  });

  it("an ambiguous answer on the creating call is never retried; before it, it is", async () => {
    const unconfirmed = { ok: false, retryable: false, error: "Facebook: a rede não confirmou a publicação. Confira na rede antes de tentar de novo." };
    const finals: [string, MediaUrl[], Record<string, unknown>][] = [
      ["POST /PAGE/feed", [], {}],
      ["POST /PAGE/photos", [img(1)], {}],
      ["POST /PAGE/videos", [vid], {}],
    ];
    for (const [key, media, options] of finals) {
      for (const body of [{ status: 503 }, metaError(1), metaError(2)]) {
        stub({ "GET /me": () => ({ id: "PAGE" }), [key]: () => body });
        expect(await facebook.publish(env, variant(options), media, tokens)).toEqual(unconfirmed);
      }
      stub({ "GET /me": () => ({ id: "PAGE" }) }); // the creating call throws (no route)
      expect(await facebook.publish(env, variant(options), media, tokens)).toEqual(unconfirmed);
    }
    stub({
      "GET /me": () => ({ id: "PAGE" }),
      "POST /PAGE/video_reels": (c) => (c.form.get("upload_phase") === "start" ? { video_id: "888" } : { status: 502 }),
      "POST https://rupload.facebook.com/video-upload/888": () => ({ success: true }),
    });
    expect(await facebook.publish(env, variant({ kind: "reel" }), [vid], tokens)).toEqual(unconfirmed);
    // Unpublished uploads and the Page lookup come before anything exists: still retryable.
    stub({ "GET /me": () => ({ id: "PAGE" }), "POST /PAGE/photos": () => ({ status: 503 }) });
    expect(await facebook.publish(env, variant(), [img(1), img(2)], tokens)).toMatchObject({ ok: false, retryable: true, error: expect.stringMatching(/HTTP 503/) });
    stub({ "GET /me": () => metaError(2) });
    expect(await facebook.publish(env, variant(), [], tokens)).toMatchObject({ ok: false, retryable: true });
  });
});
