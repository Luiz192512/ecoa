import { afterEach, describe, expect, it, vi } from "vitest";
import { linkedin } from "../src/hub/net/linkedin";
import type { HubEnv, MediaUrl, PostVariant, TokenSet } from "../src/hub/types";

const env = {} as HubEnv;
const ACCESS = "AQV-access-token-secret";
const tokens: TokenSet = { access: ACCESS, expiresAt: null };
const MEDIA_HOST = "https://media.example.com";
const UPLOAD_HOST = "https://www.linkedin.com/dms-uploads";

type Call = { url: string; init?: RequestInit };
function mockFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>): Call[] {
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
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const hdr = (c: Call, name: string) => (c.init?.headers as Record<string, string> | undefined)?.[name];
const body = (c: Call) => JSON.parse(String(c.init?.body));

afterEach(() => vi.unstubAllGlobals());

const variant = (caption: string, mediaKeys: string[] = []): PostVariant => ({ id: "v1", postId: "p1", accountId: "a1", caption, mediaKeys, options: {} });
const media = (key: string, mime: string, bytes: number): MediaUrl => ({ key, mime, bytes, url: `${MEDIA_HOST}/${key}?sig=x`, expiresAt: Date.now() + 1e6 });

// The common LinkedIn answers; tests override what they need.
function api(over: (url: string, init?: RequestInit) => Response | undefined = () => undefined) {
  let img = 0;
  return mockFetch((url, init) => {
    const o = over(url, init);
    if (o) return o;
    if (url === "https://api.linkedin.com/v2/userinfo") return json({ sub: "abc123" });
    if (url.endsWith("/rest/images?action=initializeUpload")) {
      img++;
      return json({ value: { uploadUrl: `${UPLOAD_HOST}/img${img}`, image: `urn:li:image:I${img}` } });
    }
    if (url.startsWith(MEDIA_HOST)) return new Response(new Uint8Array(10));
    if (url.startsWith(UPLOAD_HOST)) return new Response(null, { status: 201 });
    if (url.endsWith("/rest/posts")) return new Response(null, { status: 201, headers: { "x-restli-id": "urn:li:share:777" } });
    throw new Error(`unexpected ${url}`);
  });
}

describe("linkedin.publish", () => {
  it("posts text with the REST headers and escaped little text", async () => {
    const calls = api();
    const r = await linkedin.publish(env, variant("Olá (teste) #ecoa"), [], tokens);
    expect(r).toEqual({ ok: true, externalId: "urn:li:share:777", url: "https://www.linkedin.com/feed/update/urn:li:share:777" });
    const post = calls.find((c) => c.url.endsWith("/rest/posts"))!;
    expect(hdr(post, "Linkedin-Version")).toBe("202611");
    expect(hdr(post, "X-Restli-Protocol-Version")).toBe("2.0.0");
    expect(hdr(post, "authorization")).toBe(`Bearer ${ACCESS}`);
    const b = body(post);
    expect(b.author).toBe("urn:li:person:abc123");
    expect(b.commentary).toBe("Olá \\(teste\\) #ecoa");
    expect(b.visibility).toBe("PUBLIC");
    expect(b.distribution.feedDistribution).toBe("MAIN_FEED");
    expect(b.lifecycleState).toBe("PUBLISHED");
    expect(b.content).toBeUndefined();
  });

  it("uploads one image and posts it as content.media", async () => {
    const calls = api();
    const r = await linkedin.publish(env, variant("foto", ["k1"]), [media("k1", "image/jpeg", 10)], tokens);
    expect(r.ok).toBe(true);
    const put = calls.find((c) => c.url === `${UPLOAD_HOST}/img1`)!;
    expect(put.init?.method).toBe("PUT");
    expect(body(calls.find((c) => c.url.endsWith("/rest/images?action=initializeUpload"))!).initializeUploadRequest.owner).toBe("urn:li:person:abc123");
    expect(body(calls.find((c) => c.url.endsWith("/rest/posts"))!).content).toEqual({ media: { id: "urn:li:image:I1" } });
  });

  it("uploads several images and posts them as content.multiImage in order", async () => {
    const calls = api();
    const m = ["a", "b", "c"].map((k) => media(k, "image/png", 10));
    const r = await linkedin.publish(env, variant("três", ["a", "b", "c"]), m, tokens);
    expect(r.ok).toBe(true);
    expect(body(calls.find((c) => c.url.endsWith("/rest/posts"))!).content).toEqual({
      multiImage: { images: [{ id: "urn:li:image:I1" }, { id: "urn:li:image:I2" }, { id: "urn:li:image:I3" }] },
    });
  });

  it("uploads a video in parts by range, finalizes, then polls pending, available and posts once", async () => {
    const size = 10;
    const ranges: string[] = [];
    let videoStatus = "PROCESSING";
    const calls = api((url, init) => {
      if (url.endsWith("/rest/videos?action=initializeUpload"))
        return json({
          value: {
            video: "urn:li:video:V1",
            uploadToken: "",
            uploadInstructions: [
              { uploadUrl: `${UPLOAD_HOST}/part0`, firstByte: 0, lastByte: 5 },
              { uploadUrl: `${UPLOAD_HOST}/part1`, firstByte: 6, lastByte: 9 },
            ],
          },
        });
      if (url.startsWith(MEDIA_HOST)) {
        const range = (init?.headers as Record<string, string>).range;
        ranges.push(range);
        const [a, b] = range.replace("bytes=", "").split("-").map(Number);
        return new Response(new Uint8Array(b - a + 1), { status: 206 });
      }
      if (url.startsWith(`${UPLOAD_HOST}/part`)) return new Response(null, { status: 200, headers: { etag: `etag-${url.slice(-1)}` } });
      if (url.endsWith("/rest/videos?action=finalizeUpload")) return new Response(null, { status: 200 });
      if (url === "https://api.linkedin.com/rest/videos/urn%3Ali%3Avideo%3AV1") return json({ status: videoStatus });
    });
    const caption = "Vídeo novo | com (parênteses) e acentuação: ção";
    const r = await linkedin.publish(env, variant(caption, ["v"]), [media("v", "video/mp4", size)], tokens);
    expect(r.ok).toBe("pending");
    const ref = (r as { remoteRef: string }).remoteRef;
    expect(ref.startsWith("v|urn:li:video:V1|abc123|")).toBe(true);
    expect(ranges).toEqual(["bytes=0-5", "bytes=6-9"]);
    const init = body(calls.find((c) => c.url.endsWith("action=initializeUpload"))!);
    expect(init.initializeUploadRequest.fileSizeBytes).toBe(size);
    const fin = body(calls.find((c) => c.url.endsWith("action=finalizeUpload"))!);
    expect(fin.finalizeUploadRequest).toEqual({ video: "urn:li:video:V1", uploadToken: "", uploadedPartIds: ["etag-0", "etag-1"] });
    expect(calls.some((c) => c.url.endsWith("/rest/posts"))).toBe(false);

    expect(await linkedin.status(env, ref, tokens)).toEqual({ ok: "pending", remoteRef: ref });
    expect(calls.some((c) => c.url.endsWith("/rest/posts"))).toBe(false);

    videoStatus = "AVAILABLE";
    const done = await linkedin.status(env, ref, tokens);
    expect(done).toEqual({ ok: true, externalId: "urn:li:share:777", url: "https://www.linkedin.com/feed/update/urn:li:share:777" });
    const posts = calls.filter((c) => c.url.endsWith("/rest/posts"));
    expect(posts).toHaveLength(1);
    expect(body(posts[0]).content).toEqual({ media: { id: "urn:li:video:V1" } });
    expect(body(posts[0]).commentary).toBe("Vídeo novo \\| com \\(parênteses\\) e acentuação: ção");
  });

  it("reads media parts straight from R2 by range when the bucket is bound", async () => {
    const gets: unknown[] = [];
    const MEDIA = {
      get: async (key: string, o?: { range: { offset: number; length: number } }) => (gets.push([key, o?.range]), { arrayBuffer: async () => new ArrayBuffer(o?.range.length ?? 10) }),
    } as unknown as R2Bucket;
    const calls = api((url) => {
      if (url.endsWith("/rest/videos?action=initializeUpload"))
        return json({ value: { video: "urn:li:video:V1", uploadInstructions: [{ uploadUrl: `${UPLOAD_HOST}/p0`, firstByte: 0, lastByte: 5 }, { uploadUrl: `${UPLOAD_HOST}/p1`, firstByte: 6, lastByte: 9 }] } });
      if (url.startsWith(`${UPLOAD_HOST}/p`)) return new Response(null, { status: 200, headers: { etag: "e" } });
      if (url.endsWith("action=finalizeUpload")) return new Response(null, { status: 200 });
    });
    const r = await linkedin.publish({ MEDIA } as HubEnv, variant("v", ["v"]), [media("v", "video/mp4", 10)], tokens);
    expect(r.ok).toBe("pending");
    expect(gets).toEqual([["v", { offset: 0, length: 6 }], ["v", { offset: 6, length: 4 }]]);
    expect(calls.some((c) => c.url.startsWith(MEDIA_HOST))).toBe(false);
  });

  it("reports a failed video processing as final", async () => {
    api((url) => (url.includes("/rest/videos/") ? json({ status: "PROCESSING_FAILED" }) : undefined));
    const r = await linkedin.status(env, "v|urn:li:video:V1|abc123|", tokens);
    expect(r).toMatchObject({ ok: false, retryable: false });
  });

  it("rejects a malformed remoteRef without calling LinkedIn", async () => {
    const calls = api();
    expect(await linkedin.status(env, "garbage", tokens)).toMatchObject({ ok: false, retryable: false });
    expect(calls).toHaveLength(0);
  });
});

describe("linkedin publish errors", () => {
  const failPost = (status: number) => api((url) => (url.endsWith("/rest/posts") ? json({ code: "SOME_CODE", message: `token ${ACCESS}` }, status) : undefined));

  it("401 asks to reconnect and is not retryable", async () => {
    failPost(401);
    const r = await linkedin.publish(env, variant("x"), [], tokens);
    expect(r).toMatchObject({ ok: false, retryable: false });
    expect((r as { error: string }).error).toContain("Reconectar a conta");
  });

  it("429 on the post and 5xx before it are retryable", async () => {
    failPost(429);
    expect(await linkedin.publish(env, variant("x"), [], tokens)).toMatchObject({ ok: false, retryable: true });
    vi.unstubAllGlobals();
    api((url) => (url.endsWith("/userinfo") ? json({}, 503) : undefined));
    expect(await linkedin.publish(env, variant("x"), [], tokens)).toMatchObject({ ok: false, retryable: true });
  });

  it("a 5xx or a lost answer on the post itself is never retried", async () => {
    const unconfirmed = { ok: false, retryable: false, error: "LinkedIn: a rede não confirmou a publicação. Confira na rede antes de tentar de novo." };
    failPost(503);
    expect(await linkedin.publish(env, variant("x"), [], tokens)).toEqual(unconfirmed);
    vi.unstubAllGlobals();
    api((url) => {
      if (url.endsWith("/rest/posts")) throw new TypeError("network down");
    });
    expect(await linkedin.publish(env, variant("x"), [], tokens)).toEqual(unconfirmed);
  });

  it("status(): any retryable failure creating the video post becomes final", async () => {
    for (const status of [429, 503]) {
      vi.unstubAllGlobals();
      api((url) => (url.includes("/rest/videos/") ? json({ status: "AVAILABLE" }) : url.endsWith("/rest/posts") ? json({}, status) : undefined));
      expect(await linkedin.status(env, "v|urn:li:video:V1|abc123|", tokens)).toMatchObject({ ok: false, retryable: false, error: expect.stringMatching(/não confirmou/) });
    }
  });

  it("other 4xx is final and never echoes the token or LinkedIn's message", async () => {
    failPost(422);
    const r = await linkedin.publish(env, variant("x"), [], tokens);
    expect(r).toMatchObject({ ok: false, retryable: false });
    expect((r as { error: string }).error).toContain("422 SOME_CODE");
    expect(JSON.stringify(r)).not.toContain(ACCESS);
  });

  it("a network exception is retryable", async () => {
    mockFetch(() => {
      throw new TypeError("network down");
    });
    expect(await linkedin.publish(env, variant("x"), [], tokens)).toMatchObject({ ok: false, retryable: true });
  });

  it("never sends the bearer token to a non-LinkedIn upload host", async () => {
    const calls = api((url) =>
      url.endsWith("/rest/images?action=initializeUpload") ? json({ value: { uploadUrl: "https://evil.example.com/up", image: "urn:li:image:I1" } }) : url.startsWith("https://evil") ? new Response(null, { status: 201 }) : undefined,
    );
    await linkedin.publish(env, variant("x", ["k"]), [media("k", "image/jpeg", 10)], tokens);
    expect(hdr(calls.find((c) => c.url.startsWith("https://evil"))!, "authorization")).toBeUndefined();
  });
});
