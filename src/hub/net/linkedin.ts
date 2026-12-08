// LinkedIn adapter: the owner's personal profile only (plan D3). App products: "Sign In with LinkedIn using OpenID
// Connect" (openid, profile) and "Share on LinkedIn" (w_member_social).
// Docs: https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow
//       https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/sign-in-with-linkedin-v2
//       https://learn.microsoft.com/en-us/linkedin/shared/authentication/programmatic-refresh-tokens
// Errors carry the HTTP status and LinkedIn's error code only: never a token, code or secret.
import type { HubEnv, MediaUrl, NetworkAdapter, PostVariant, PublishResult, TokenSet } from "../types";

const AUTH = "https://www.linkedin.com/oauth/v2/authorization";
const TOKEN = "https://www.linkedin.com/oauth/v2/accessToken";
const USERINFO = "https://api.linkedin.com/v2/userinfo";
export const LINKEDIN_SCOPES = ["openid", "profile", "w_member_social"];

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  refresh_token_expires_in?: number;
  scope?: string;
}

function creds(env: HubEnv): { id: string; secret: string } {
  if (!env.LINKEDIN_CLIENT_ID || !env.LINKEDIN_CLIENT_SECRET) {
    throw new Error("LinkedIn is not configured: set LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET");
  }
  return { id: env.LINKEDIN_CLIENT_ID, secret: env.LINKEDIN_CLIENT_SECRET };
}

async function fail(what: string, res: Response): Promise<Error> {
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  const code = typeof body?.error === "string" && /^[a-z_]{1,64}$/.test(body.error) ? ` ${body.error}` : "";
  return new Error(`LinkedIn ${what} failed: HTTP ${res.status}${code}`);
}

async function tokenCall(form: Record<string, string>): Promise<Response> {
  return fetch(TOKEN, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form),
  });
}

function toTokens(t: TokenResponse, now: number, prev?: TokenSet): TokenSet {
  if (!t.access_token) throw new Error("LinkedIn token response has no access_token");
  const tokens: TokenSet = { access: t.access_token, expiresAt: t.expires_in ? now + t.expires_in * 1000 : null };
  // Refresh tokens come back only for apps LinkedIn enabled for programmatic refresh; keep one if present.
  const refresh = t.refresh_token ?? prev?.refresh;
  if (refresh) {
    tokens.refresh = refresh;
    tokens.refreshExpiresAt = t.refresh_token_expires_in ? now + t.refresh_token_expires_in * 1000 : (prev?.refreshExpiresAt ?? null);
  }
  return tokens;
}


// ---- Publishing (Phase 3) ----
// Docs: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api
//       https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/images-api
//       https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/videos-api
// Text and image posts are created inside publish(). A video is uploaded and finalized inside publish(), which then
// returns { ok: "pending", remoteRef }; LinkedIn processes it asynchronously and status() creates the post once the
// video is AVAILABLE. status() never sees the PostVariant, so remoteRef carries everything it needs:
//   "v|<video URN>|<person id>|<caption, UTF-8 base64url>"
// A LinkedIn caption is at most 3000 characters, so remoteRef stays under ~12 KB (D1's remote_ref is unbounded TEXT).
const REST = "https://api.linkedin.com/rest";
const REST_HEADERS = { "Linkedin-Version": "202611", "X-Restli-Protocol-Version": "2.0.0" };

// Thrown inside publish()/status() to return a PublishResult; anything else thrown is a network error (retryable).
class Stop {
  constructor(readonly result: PublishResult) {}
}

const fails = (retryable: boolean, error: string) => new Stop({ ok: false, retryable, error });

// HTTP status and LinkedIn's short code only: a body can echo request data.
async function apiFail(what: string, res: Response): Promise<Stop> {
  const body = (await res.json().catch(() => null)) as { code?: unknown } | null;
  const code = typeof body?.code === "string" && /^[A-Z_]{1,64}$/.test(body.code) ? ` ${body.code}` : "";
  if (res.status === 401) return fails(false, "Reconectar a conta: o acesso ao LinkedIn expirou ou foi revogado.");
  if (res.status === 429) return fails(true, `O LinkedIn limitou as publicações por agora (${what}). Vamos tentar de novo.`);
  if (res.status >= 500) return fails(true, `O LinkedIn está instável (${what}: HTTP ${res.status}). Vamos tentar de novo.`);
  return fails(false, `O LinkedIn recusou a publicação (${what}: HTTP ${res.status}${code}).`);
}

async function rest(token: string, path: string, body?: unknown): Promise<Response> {
  return fetch(`${REST}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${token}`, ...REST_HEADERS, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function restJson<T>(token: string, what: string, path: string, body?: unknown): Promise<T> {
  const res = await rest(token, path, body);
  if (!res.ok) throw await apiFail(what, res);
  return (await res.json()) as T;
}

// Upload URLs are LinkedIn hosts; the bearer token never goes anywhere else.
function uploadHeaders(url: string, token: string): Record<string, string> {
  const h: Record<string, string> = { "content-type": "application/octet-stream" };
  if (/(^|\.)linkedin\.com$/.test(new URL(url).hostname)) h.authorization = `Bearer ${token}`;
  return h;
}

// Straight from R2: a Worker fetching its own workers.dev URL is refused. The signed link is only a fallback for a
// Worker without the bucket. A video part is at most ~4 MB, so one part is held in memory, never a whole video.
async function readMedia(env: HubEnv, m: MediaUrl, range?: [number, number]): Promise<ArrayBuffer> {
  let buf: ArrayBuffer;
  if (env.MEDIA) {
    const obj = await env.MEDIA.get(m.key, range ? { range: { offset: range[0], length: range[1] - range[0] + 1 } } : undefined);
    if (!obj) throw fails(false, "A mídia do post não foi encontrada.");
    buf = await obj.arrayBuffer();
  } else {
    const res = await fetch(m.url, range ? { headers: { range: `bytes=${range[0]}-${range[1]}` } } : undefined);
    if (!res.ok) throw fails(res.status >= 500, `Não foi possível ler a mídia do post (HTTP ${res.status}).`);
    buf = await res.arrayBuffer();
  }
  if (range && buf.byteLength !== range[1] - range[0] + 1) throw fails(true, "A mídia do post veio incompleta. Vamos tentar de novo.");
  return buf;
}

// Posts API commentary is "little text": these characters must be escaped or LinkedIn drops the text after them.
// '#' is left alone so hashtags still work.
const littleText = (s: string) => s.replace(/[\\|{}@[\]()<>*_~]/g, (c) => `\\${c}`);

const b64url = (s: string) => {
  let bin = "";
  for (const b of new TextEncoder().encode(s)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const unb64url = (s: string) => {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
};

// The token is all publish() gets, so the author comes from userinfo (the same sub exchange() stored as externalId).
async function personId(token: string): Promise<string> {
  const res = await fetch(USERINFO, { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) throw await apiFail("perfil", res);
  const u = (await res.json().catch(() => ({}))) as { sub?: string };
  if (!u.sub) throw fails(false, "O LinkedIn não informou o perfil da conta. Reconectar a conta pode resolver.");
  return u.sub;
}

// The call that creates the post: a lost answer or a 5xx may still have posted, so it is never retried on its own.
const UNCONFIRMED = fails(false, "LinkedIn: a rede não confirmou a publicação. Confira na rede antes de tentar de novo.");

async function createPost(token: string, person: string, caption: string, content?: unknown): Promise<PublishResult> {
  const res = await rest(token, "/posts", {
    author: `urn:li:person:${person}`,
    commentary: littleText(caption),
    visibility: "PUBLIC",
    distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
    ...(content ? { content } : {}),
    lifecycleState: "PUBLISHED",
    isReshareDisabledByAuthor: false,
  }).catch(() => {
    throw UNCONFIRMED;
  });
  if (res.status >= 500) throw UNCONFIRMED;
  if (!res.ok) throw await apiFail("post", res);
  const urn = res.headers.get("x-restli-id");
  if (!urn) throw fails(false, "O LinkedIn aceitou o post mas não devolveu o id dele. Confira o perfil antes de tentar de novo.");
  return { ok: true, externalId: urn, url: `https://www.linkedin.com/feed/update/${urn}` };
}

async function uploadImage(env: HubEnv, token: string, person: string, m: MediaUrl): Promise<string> {
  const init = await restJson<{ value: { uploadUrl: string; image: string } }>(token, "imagem", "/images?action=initializeUpload", {
    initializeUploadRequest: { owner: `urn:li:person:${person}` },
  });
  const body = await readMedia(env, m);
  const put = await fetch(init.value.uploadUrl, { method: "PUT", headers: uploadHeaders(init.value.uploadUrl, token), body });
  if (!put.ok) throw await apiFail("envio da imagem", put);
  return init.value.image;
}

interface VideoInit {
  value: { video: string; uploadToken?: string; uploadInstructions: { uploadUrl: string; firstByte: number; lastByte: number }[] };
}

async function uploadVideo(env: HubEnv, token: string, person: string, m: MediaUrl): Promise<string> {
  const init = await restJson<VideoInit>(token, "vídeo", "/videos?action=initializeUpload", {
    initializeUploadRequest: { owner: `urn:li:person:${person}`, fileSizeBytes: m.bytes, uploadCaptions: false, uploadThumbnail: false },
  });
  const ids: string[] = [];
  for (const part of init.value.uploadInstructions) {
    const body = await readMedia(env, m, [part.firstByte, part.lastByte]);
    const put = await fetch(part.uploadUrl, { method: "PUT", headers: uploadHeaders(part.uploadUrl, token), body });
    if (!put.ok) throw await apiFail("envio do vídeo", put);
    const etag = put.headers.get("etag");
    if (!etag) throw fails(true, "O LinkedIn não confirmou uma parte do vídeo. Vamos tentar de novo.");
    ids.push(etag);
  }
  const fin = await rest(token, "/videos?action=finalizeUpload", {
    finalizeUploadRequest: { video: init.value.video, uploadToken: init.value.uploadToken ?? "", uploadedPartIds: ids },
  });
  if (!fin.ok) throw await apiFail("finalização do vídeo", fin);
  return init.value.video;
}

async function publishPost(env: HubEnv, v: PostVariant, media: MediaUrl[], token: string): Promise<PublishResult> {
  const videos = media.filter((m) => m.mime.startsWith("video/"));
  if (videos.length && media.length > 1) return { ok: false, retryable: false, error: "No LinkedIn um post leva um vídeo sozinho, sem outras mídias." };
  const person = await personId(token);
  if (videos.length) {
    const video = await uploadVideo(env, token, person, videos[0]);
    return { ok: "pending", remoteRef: `v|${video}|${person}|${b64url(v.caption)}` };
  }
  if (!media.length) return createPost(token, person, v.caption);
  const images: string[] = [];
  for (const m of media) images.push(await uploadImage(env, token, person, m));
  const content = images.length === 1 ? { media: { id: images[0] } } : { multiImage: { images: images.map((id) => ({ id })) } };
  return createPost(token, person, v.caption, content);
}

// Safe to call many times: it creates the post only on the call that sees AVAILABLE, and returns { ok: true } then,
// after which the pipeline must stop polling (it records externalId and never calls status() for that ref again).
async function videoStatus(remoteRef: string, token: string): Promise<PublishResult> {
  const [kind, video, person, caption] = remoteRef.split("|");
  if (kind !== "v" || !video || !person || caption === undefined) return { ok: false, retryable: false, error: "Referência de publicação do LinkedIn inválida." };
  const s = await restJson<{ status?: string }>(token, "status do vídeo", `/videos/${encodeURIComponent(video)}`);
  // Never "try again" here: the next poll would create the post a second time.
  if (s.status === "AVAILABLE")
    return createPost(token, person, unb64url(caption), { media: { id: video } }).catch((e) => {
      throw e instanceof Stop && e.result.ok === false && e.result.retryable ? UNCONFIRMED : e;
    });
  if (s.status === "PROCESSING_FAILED") return { ok: false, retryable: false, error: "O LinkedIn não conseguiu processar o vídeo. Tente outro arquivo." };
  return { ok: "pending", remoteRef };
}

async function guard(run: () => Promise<PublishResult>): Promise<PublishResult> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof Stop) return e.result;
    return { ok: false, retryable: true, error: "Falha de rede ao falar com o LinkedIn. Vamos tentar de novo." };
  }
}

export const linkedin: NetworkAdapter = {
  network: "linkedin",

  authUrl(env, state, redirect) {
    const { id } = creds(env);
    const q = new URLSearchParams({ response_type: "code", client_id: id, redirect_uri: redirect, state, scope: LINKEDIN_SCOPES.join(" ") });
    return `${AUTH}?${q}`;
  },

  async exchange(env, code, redirect) {
    const { id, secret } = creds(env);
    const now = Date.now();
    const res = await tokenCall({ grant_type: "authorization_code", code, client_id: id, client_secret: secret, redirect_uri: redirect });
    if (!res.ok) throw await fail("token exchange", res);
    const t = (await res.json().catch(() => ({}))) as TokenResponse;
    const tokens = toTokens(t, now);

    const me = await fetch(USERINFO, { headers: { authorization: `Bearer ${tokens.access}` } });
    if (!me.ok) throw await fail("userinfo", me);
    const u = (await me.json().catch(() => ({}))) as { sub?: string; name?: string; picture?: string };
    if (!u.sub) throw new Error("LinkedIn userinfo has no sub");

    // LinkedIn has returned `scope` both space- and comma-delimited; fall back to what was requested.
    const scopes = t.scope ? t.scope.split(/[\s,]+/).filter(Boolean) : [...LINKEDIN_SCOPES];
    return {
      tokens,
      accounts: [
        {
          network: "linkedin",
          externalId: `urn:li:person:${u.sub}`, // the Person URN that Share on LinkedIn uses as post author
          name: u.name ?? "LinkedIn",
          avatarUrl: u.picture ?? null,
          scopes,
          tokenExpiresAt: tokens.expiresAt,
        },
      ],
    };
  },

  async refresh(env, tokens) {
    const now = Date.now();
    // Programmatic refresh is only enabled for some partners; without a live refresh token the owner reconnects.
    if (!tokens.refresh || (tokens.refreshExpiresAt != null && tokens.refreshExpiresAt <= now)) return null;
    const { id, secret } = creds(env);
    const res = await tokenCall({ grant_type: "refresh_token", refresh_token: tokens.refresh, client_id: id, client_secret: secret });
    if (res.status >= 400 && res.status < 500) return null; // invalid, expired or revoked: reconnect
    if (!res.ok) throw await fail("token refresh", res);
    return toTokens((await res.json().catch(() => ({}))) as TokenResponse, now, tokens);
  },

  // No call on purpose: LinkedIn documents no token revocation endpoint (the authentication docs list only
  // authorization, accessToken and introspectToken, and the OIDC discovery document has no revocation_endpoint).
  // Forgetting the sealed token is the disconnect; the owner can also remove the app at linkedin.com/psettings.
  async disconnect() {},

  publish: (env, v, media, tokens) => guard(() => publishPost(env, v, media, tokens.access)),
  status: (_env, remoteRef, tokens) => guard(() => videoStatus(remoteRef, tokens.access)),
  // A personal profile has no analytics on the self-serve products (member post analytics need the Community Management
  // API, approval only): nothing to fetch, so the runner simply gets no rows.
  insights: async () => [],
};
