import { describe, expect, it } from "vitest";
import { makeD1 } from "./d1shim";
import { bucketName, confirmUpload, mediaInfo, presign, serveMedia, signedUrl, uploadUrl } from "../src/hub/media";
import type { HubEnv } from "../src/hub/types";

// In-memory stand-in for the R2 binding: head, get (with {offset, length} or {suffix}), put, delete.
function fakeR2() {
  const objs = new Map<string, { data: Uint8Array; type?: string }>();
  const meta = (key: string, o: { data: Uint8Array; type?: string }) => ({ key, size: o.data.length, httpEtag: '"e"', httpMetadata: o.type ? { contentType: o.type } : {} });
  return {
    objs,
    put: async (key: string, data: string | Uint8Array, type?: string) => void objs.set(key, { data: typeof data === "string" ? new TextEncoder().encode(data) : data, type }),
    head: async (key: string) => (objs.has(key) ? meta(key, objs.get(key)!) : null),
    delete: async (key: string) => void objs.delete(key),
    get: async (key: string, opts?: { range?: { offset?: number; length?: number; suffix?: number } }) => {
      const o = objs.get(key);
      if (!o) return null;
      const r = opts?.range;
      const data = !r ? o.data : r.suffix != null ? o.data.slice(-r.suffix) : o.data.slice(r.offset ?? 0, (r.offset ?? 0) + (r.length ?? o.data.length));
      return { ...meta(key, o), body: new Blob([data]).stream() };
    },
  };
}

const KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
const makeEnv = () => {
  const MEDIA = fakeR2();
  const env = { DB: makeD1(), MEDIA, HUB_TOKEN_KEY: KEY, R2_ACCOUNT_ID: "acct123", R2_ACCESS_KEY_ID: "AKID", R2_SECRET_ACCESS_KEY: "secret" } as unknown as HubEnv;
  return { env, MEDIA };
};
const NOW = Date.UTC(2026, 11, 8, 12, 0, 0);
const file = { name: "../../evil name.PHP", mime: "video/mp4", bytes: 10 };

describe("hub media", () => {
  it("presigns with SigV4 (AWS's published GET example)", async () => {
    const url = await presign({
      method: "GET", host: "examplebucket.s3.amazonaws.com", path: "/test.txt", region: "us-east-1", service: "s3",
      accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
      now: Date.UTC(2013, 4, 24), expiresS: 86400,
    });
    expect(url).toBe(
      "https://examplebucket.s3.amazonaws.com/test.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404",
    );
  });

  it("names the bucket from R2_BUCKET, else a workers.dev origin, else ecoa-media", () => {
    expect(bucketName({ R2_BUCKET: "b" } as unknown as HubEnv)).toBe("b");
    expect(bucketName({} as HubEnv, "https://ecoa.me.workers.dev")).toBe("ecoa-media");
    expect(bucketName({} as HubEnv, "https://myname.sub.workers.dev")).toBe("myname-media");
    expect(bucketName({} as HubEnv, "https://social.example.com")).toBe("ecoa-media");
  });

  it("hands out a key and a presigned PUT, and records a pending row", async () => {
    const { env } = makeEnv();
    const r = await uploadUrl(env, "ws/../1", file, NOW);
    expect(r.key).toMatch(/^ws1\/2026-12\/[0-9a-f]{32}\.mp4$/);
    expect(r.expiresAt).toBe(NOW + 3600_000);
    const u = new URL(r.url);
    expect(u.host).toBe("acct123.r2.cloudflarestorage.com");
    expect(u.pathname).toBe(`/${bucketName(env)}/${r.key}`);
    expect(u.searchParams.get("X-Amz-Credential")).toBe("AKID/20261208/auto/s3/aws4_request");
    expect(u.searchParams.get("X-Amz-SignedHeaders")).toBe("host");
    expect(u.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);
    const row = await env.DB.prepare("SELECT status, mime, bytes FROM hub_media WHERE key = ?").bind(r.key).first();
    expect(row).toEqual({ status: "pending", mime: "video/mp4", bytes: 10 });
  });

  it("refuses without R2 credentials, and SVG", async () => {
    const { env } = makeEnv();
    await expect(uploadUrl({ ...env, R2_SECRET_ACCESS_KEY: undefined } as HubEnv, "default", file, NOW)).rejects.toThrow(/credentials/);
    await expect(uploadUrl(env, "default", { ...file, mime: "image/svg+xml" }, NOW)).rejects.toThrow();
  });

  it("confirms an upload that is there, and lists it", async () => {
    const { env, MEDIA } = makeEnv();
    const { key } = await uploadUrl(env, "default", file, NOW);
    await expect(mediaInfo(env.DB, [key])).resolves.toEqual([]); // pending is not listed
    await MEDIA.put(key, "0123456789", "video/quicktime");
    const info = await confirmUpload(env, key, { width: 1080, height: 1920.4, durationMs: 5000 });
    expect(info).toEqual({ key, mime: "video/quicktime", bytes: 10, width: 1080, height: 1920, durationMs: 5000 });
    const { key: k2 } = await uploadUrl(env, "default", { ...file, mime: "image/png" }, NOW);
    await MEDIA.put(k2, "0123456789");
    await confirmUpload(env, k2, {});
    expect((await mediaInfo(env.DB, [k2, "nope", key])).map((m) => m.key)).toEqual([k2, key]);
  });

  it("refuses a confirm when the object is missing or another size", async () => {
    const { env, MEDIA } = makeEnv();
    const { key } = await uploadUrl(env, "default", file, NOW);
    await expect(confirmUpload(env, key, {})).rejects.toThrow(/not found/);
    await MEDIA.put(key, "way more than ten bytes");
    await expect(confirmUpload(env, key, {})).rejects.toThrow(/size/);
    expect(MEDIA.objs.has(key)).toBe(false);
    await expect(confirmUpload(env, "unknown", {})).rejects.toThrow(/unknown/);
  });

  it("serves a signed link, with Range, and refuses expired or tampered ones", async () => {
    const { env, MEDIA } = makeEnv();
    const key = "default/2026-12/abc.mp4";
    await MEDIA.put(key, "0123456789", "video/mp4");
    const m = await signedUrl(env, "https://x.test/", { key, mime: "video/mp4", bytes: 10 }, NOW);
    expect(m.expiresAt).toBe(NOW + 6 * 3600_000);
    expect(m.url).toMatch(/^https:\/\/x\.test\/m\/default\/2026-12\/abc\.mp4\?e=\d+&s=[A-Za-z0-9_-]{43}$/);
    const get = (url: string, headers: Record<string, string> = {}, method = "GET") => serveMedia(env, new Request(url, { method, headers }), NOW);

    const full = await get(m.url);
    expect(full.status).toBe(200);
    expect(await full.text()).toBe("0123456789");
    expect(full.headers.get("Content-Type")).toBe("video/mp4");
    expect(full.headers.get("Content-Length")).toBe("10");
    expect(full.headers.get("Accept-Ranges")).toBe("bytes");

    const part = await get(m.url, { Range: "bytes=2-5" });
    expect(part.status).toBe(206);
    expect(part.headers.get("Content-Range")).toBe("bytes 2-5/10");
    expect(await part.text()).toBe("2345");
    const tail = await get(m.url, { Range: "bytes=-3" });
    expect([tail.status, await tail.text(), tail.headers.get("Content-Range")]).toEqual([206, "789", "bytes 7-9/10"]);
    const open = await get(m.url, { Range: "bytes=8-" });
    expect([open.status, await open.text()]).toEqual([206, "89"]);
    expect((await get(m.url, { Range: "bytes=20-" })).status).toBe(416);
    const head = await get(m.url, {}, "HEAD");
    expect([head.status, head.headers.get("Content-Length"), await head.text()]).toEqual([200, "10", ""]);

    expect((await serveMedia(env, new Request(m.url), m.expiresAt)).status).toBe(403); // expired
    expect((await get(m.url.replace("abc.mp4", "abd.mp4"))).status).toBe(403); // another key
    expect((await get(m.url.replace(/e=\d+/, `e=${m.expiresAt + 1}`))).status).toBe(403); // longer expiry
    expect((await get(m.url.replace(/s=./, (x) => (x === "s=A" ? "s=B" : "s=A")))).status).toBe(403); // tampered
    expect((await get("https://x.test/m/" + key)).status).toBe(403); // unsigned

    await MEDIA.delete(key);
    expect((await get(m.url)).status).toBe(404);
  });
});
