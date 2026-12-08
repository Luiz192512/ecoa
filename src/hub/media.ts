// Media for posts (task 3.3). The browser uploads straight to R2 with a presigned PUT (big videos don't fit through a
// Worker's 100 MB body limit), then confirms; networks fetch the file through a signed link this Worker serves.
import { ORIGIN } from "../brand";
import type { HubEnv, MediaInfo, MediaUrl } from "./types";
import { MAX_UPLOAD_BYTES, MEDIA_URL_TTL_MS } from "./types";

const enc = new TextEncoder();
const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const b64url = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function hmac(key: ArrayBuffer | Uint8Array, data: string): Promise<ArrayBuffer> {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", k, enc.encode(data));
}

// RFC 3986 encoding, as SigV4 wants it (encodeURIComponent leaves !'()* alone).
const uriEncode = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
const encodeKey = (key: string) => key.split("/").map(uriEncode).join("/");

// The media bucket's name. The R2 binding doesn't expose it: R2_BUCKET (a wrangler var) wins; otherwise setup's own
// naming, "<worker name>-media", with the worker name read from a workers.dev ORIGIN; otherwise "ecoa-media".
export function bucketName(env: HubEnv, origin = ORIGIN): string {
  const set = (env as unknown as { R2_BUCKET?: string }).R2_BUCKET;
  if (set) return set;
  const m = origin.match(/^https?:\/\/([a-z0-9-]+)\.[^.]+\.workers\.dev\b/i);
  return m ? `${m[1].toLowerCase()}-media` : "ecoa-media";
}

// AWS SigV4 query-string presign (signed header: host only; UNSIGNED-PAYLOAD). Exported for the test vector.
export async function presign(o: {
  method: string; host: string; path: string; region: string; service: string;
  accessKeyId: string; secretAccessKey: string; now: number; expiresS: number;
}): Promise<string> {
  const amzDate = new Date(o.now).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const day = amzDate.slice(0, 8);
  const scope = `${day}/${o.region}/${o.service}/aws4_request`;
  const q: [string, string][] = [
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", `${o.accessKeyId}/${scope}`],
    ["X-Amz-Date", amzDate],
    ["X-Amz-Expires", String(o.expiresS)],
    ["X-Amz-SignedHeaders", "host"],
  ];
  const query = q.map(([k, v]) => `${uriEncode(k)}=${uriEncode(v)}`).sort().join("&");
  const canonical = [o.method, o.path, query, `host:${o.host}`, "", "host", "UNSIGNED-PAYLOAD"].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, hex(await crypto.subtle.digest("SHA-256", enc.encode(canonical)))].join("\n");
  let k = await hmac(enc.encode("AWS4" + o.secretAccessKey), day);
  for (const part of [o.region, o.service, "aws4_request"]) k = await hmac(k, part);
  return `https://${o.host}${o.path}?${query}&X-Amz-Signature=${hex(await hmac(k, toSign))}`;
}

const EXT: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/heic": "heic",
  "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm",
};
// image/* or video/*, never SVG: it would run script when opened from our own origin.
const mediaMime = (m: string) => /^(image|video)\/[a-z0-9.+-]+$/.test(m) && m !== "image/svg+xml";

// A presigned PUT URL for one new object, plus its row in hub_media (status 'pending').
export async function uploadUrl(
  env: HubEnv,
  workspaceId: string,
  file: { name: string; mime: string; bytes: number },
  now: number,
): Promise<{ key: string; url: string; expiresAt: number }> {
  const { R2_ACCOUNT_ID: account, R2_ACCESS_KEY_ID: accessKeyId, R2_SECRET_ACCESS_KEY: secretAccessKey } = env;
  if (!account || account.startsWith("REPLACE") || !accessKeyId || !secretAccessKey) {
    throw new Error("media: R2 upload credentials missing (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY)");
  }
  const mime = file.mime.split(";")[0].trim().toLowerCase();
  if (!mediaMime(mime)) throw new Error("media: only images and videos");
  if (!(file.bytes > 0 && file.bytes <= MAX_UPLOAD_BYTES)) throw new Error("media: bad size");
  // The file name is never used: the extension comes from the type.
  const ext = EXT[mime] ?? (mime.split("/")[1].replace(/[^a-z0-9]/g, "").slice(0, 8) || "bin");
  const ws = workspaceId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64) || "default";
  const key = `${ws}/${new Date(now).toISOString().slice(0, 7)}/${hex(crypto.getRandomValues(new Uint8Array(16)))}.${ext}`;
  await env.DB.prepare("INSERT INTO hub_media (key, workspace_id, mime, bytes, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)")
    .bind(key, ws, mime, file.bytes, now).run();
  const expiresS = 3600;
  const url = await presign({
    method: "PUT", host: `${account}.r2.cloudflarestorage.com`, path: `/${uriEncode(bucketName(env))}/${encodeKey(key)}`,
    region: "auto", service: "s3", accessKeyId, secretAccessKey, now, expiresS,
  });
  return { key, url, expiresAt: now + expiresS * 1000 };
}

interface Row { key: string; mime: string; bytes: number; width: number | null; height: number | null; duration_ms: number | null; status: string }
const toInfo = (r: Row): MediaInfo => ({
  key: r.key, mime: r.mime, bytes: r.bytes,
  ...(r.width != null && { width: r.width }), ...(r.height != null && { height: r.height }), ...(r.duration_ms != null && { durationMs: r.duration_ms }),
});

// After the browser's PUT: checks the object in R2 (size, type), stores what the browser measured, marks it 'ready'.
export async function confirmUpload(
  env: HubEnv,
  key: string,
  measured: { width?: number; height?: number; durationMs?: number },
): Promise<MediaInfo> {
  if (!env.MEDIA) throw new Error("media: no MEDIA bucket bound");
  const row = await env.DB.prepare("SELECT * FROM hub_media WHERE key = ?").bind(key).first<Row>();
  if (!row) throw new Error("media: unknown key");
  if (row.status === "ready") return toInfo(row);
  const obj = await env.MEDIA.head(key);
  if (!obj) throw new Error("media: upload not found in R2");
  // The browser PUTs exactly the File it declared; anything else is a different file or a cut-off upload.
  if (obj.size > MAX_UPLOAD_BYTES || obj.size !== row.bytes) {
    await env.MEDIA.delete(key);
    throw new Error(`media: size ${obj.size} does not match the declared ${row.bytes}`);
  }
  const ct = obj.httpMetadata?.contentType?.split(";")[0].trim().toLowerCase();
  const mime = ct && mediaMime(ct) ? ct : row.mime;
  const int = (v?: number) => (v != null && Number.isFinite(v) && v > 0 ? Math.round(v) : null);
  const out = await env.DB.prepare(
    "UPDATE hub_media SET mime = ?, bytes = ?, width = ?, height = ?, duration_ms = ?, status = 'ready' WHERE key = ? RETURNING *",
  ).bind(mime, obj.size, int(measured.width), int(measured.height), int(measured.durationMs), key).first<Row>();
  return toInfo(out!);
}

// The 'ready' media rows for these keys, in the order given (missing ones left out).
export async function mediaInfo(db: D1Database, keys: string[]): Promise<MediaInfo[]> {
  const found = new Map<string, MediaInfo>();
  const uniq = [...new Set(keys)];
  for (let i = 0; i < uniq.length; i += 90) { // D1: at most 100 bound params
    const part = uniq.slice(i, i + 90);
    const { results } = await db.prepare(`SELECT * FROM hub_media WHERE status = 'ready' AND key IN (${part.map(() => "?").join(",")})`)
      .bind(...part).all<Row>();
    for (const r of results) found.set(r.key, toInfo(r));
  }
  return keys.flatMap((k) => found.get(k) ?? []);
}

// Separate from token sealing: HMAC(HUB_TOKEN_KEY bytes, fixed label) is the link-signing key.
async function linkKey(env: HubEnv): Promise<CryptoKey> {
  if (!env.HUB_TOKEN_KEY) throw new Error("HUB_TOKEN_KEY is not set");
  const raw = Uint8Array.from(atob(env.HUB_TOKEN_KEY.trim()), (c) => c.charCodeAt(0));
  const derived = await hmac(raw, "ecoa-media-v1");
  return crypto.subtle.importKey("raw", derived, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

// A link a network can fetch: <origin>/m/<key>?e=<expiry>&s=<signature>.
export async function signedUrl(env: HubEnv, origin: string, info: MediaInfo, now: number, ttlMs = MEDIA_URL_TTL_MS): Promise<MediaUrl> {
  const expiresAt = now + ttlMs;
  const sig = b64url(await crypto.subtle.sign("HMAC", await linkKey(env), enc.encode(`${info.key}\n${expiresAt}`)));
  return { ...info, url: `${origin.replace(/\/+$/, "")}/m/${encodeKey(info.key)}?e=${expiresAt}&s=${sig}`, expiresAt };
}

// Single byte range only; anything else (several ranges, junk) is ignored and the whole file is sent, as RFC 9110 allows.
function parseRange(h: string | null, size: number): { offset: number; length: number } | "unsatisfiable" | null {
  const m = h?.match(/^bytes=(\d*)-(\d*)$/);
  if (!m || (!m[1] && !m[2])) return null;
  let start: number, end: number;
  if (!m[1]) { // suffix: the last n bytes
    const n = Number(m[2]);
    if (n === 0) return "unsatisfiable";
    start = Math.max(0, size - n); end = size - 1;
  } else {
    start = Number(m[1]); end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (m[2] && Number(m[2]) < start) return null;
  }
  if (start >= size) return "unsatisfiable";
  return { offset: start, length: end - start + 1 };
}

// GET/HEAD /m/<key>: public (no login), only with a valid, unexpired signature. Streams from R2, supports Range.
export async function serveMedia(env: HubEnv, req: Request, now: number): Promise<Response> {
  const url = new URL(req.url);
  const denied = () => new Response("forbidden", { status: 403 });
  let key: string;
  try { key = url.pathname.slice("/m/".length).split("/").map(decodeURIComponent).join("/"); } catch { return denied(); }
  const e = url.searchParams.get("e") ?? "", s = url.searchParams.get("s") ?? "";
  if (!key || !/^\d{1,16}$/.test(e) || Number(e) <= now || !/^[A-Za-z0-9_-]{43}$/.test(s)) return denied();
  let ok = false;
  try { ok = await crypto.subtle.verify("HMAC", await linkKey(env), unb64url(s), enc.encode(`${key}\n${e}`)); } catch { ok = false; }
  if (!ok) return denied(); // verify() compares in constant time
  if (!env.MEDIA) return new Response("not found", { status: 404 });

  const head = await env.MEDIA.head(key);
  if (!head) return new Response("not found", { status: 404 });
  const ct = head.httpMetadata?.contentType?.split(";")[0].trim().toLowerCase();
  const headers = new Headers({
    "Content-Type": ct && mediaMime(ct) ? ct : "application/octet-stream",
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=3600",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox",
    ETag: head.httpEtag,
  });
  const range = parseRange(req.headers.get("Range"), head.size);
  if (range === "unsatisfiable") {
    headers.set("Content-Range", `bytes */${head.size}`);
    return new Response(null, { status: 416, headers });
  }
  const length = range ? range.length : head.size;
  headers.set("Content-Length", String(length));
  if (range) headers.set("Content-Range", `bytes ${range.offset}-${range.offset + length - 1}/${head.size}`);
  const status = range ? 206 : 200;
  if (req.method === "HEAD") return new Response(null, { status, headers });
  const obj = await env.MEDIA.get(key, range ? { range } : undefined);
  if (!obj) return new Response("not found", { status: 404 });
  return new Response(obj.body, { status, headers });
}
