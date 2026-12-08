// Facebook Login for Business on FewChat's own Meta app, with the Hub's own configuration (META_HUB_LOGIN_CONFIG_ID,
// a "User access token" configuration). One login returns every Page the owner shared, each with its own page token,
// and every Instagram professional account linked to those Pages (published through the Page's token).
// Publish/status in Phase 3 (below), insights in Phase 4.
import { authorizeUrl } from "../../meta";
import type { AccountDraft, HubEnv, MediaUrl, NetworkAdapter, PublishResult, PostVariant, TokenSet } from "../types";

const GRAPH = "https://graph.facebook.com/v26.0";

const later = (what: string) => () => {
  throw new Error(`facebook: ${what} not implemented yet`);
};

// Same app choice as src/index.ts: an install still on Instagram Login names its Meta app in META_UNIFIED_APP_*.
const app = (env: HubEnv) => ({ id: env.META_UNIFIED_APP_ID || env.META_IG_APP_ID, secret: env.META_UNIFIED_APP_SECRET || env.META_APP_SECRET });

// Errors carry the step and Meta's code only: Meta's own messages can echo request values, so never the body or URL.
async function meta<T>(step: string, url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  const body = (await r.json().catch(() => ({}))) as T & { error?: { code?: number } };
  if (!r.ok || body.error) throw new Error(`meta ${step} failed: ${body.error?.code ? `code ${body.error.code}` : `http ${r.status}`}`);
  return body;
}
const graphOnly = (url: string): string | undefined => {
  try {
    return new URL(url).origin === "https://graph.facebook.com" ? url : undefined;
  } catch {
    return undefined;
  }
};
const bearer = (token: string) => ({ headers: { Authorization: `Bearer ${token}` } });
const expiry = (expiresIn: number | undefined, now: number) => (expiresIn ? now + expiresIn * 1000 : null);

type Token = { access_token?: string; expires_in?: number };
async function longLived(env: HubEnv, token: string, now: number): Promise<TokenSet> {
  const { id, secret } = app(env);
  const q = new URLSearchParams({ grant_type: "fb_exchange_token", client_id: id, client_secret: secret, fb_exchange_token: token });
  const t = await meta<Token>("long-lived token", `${GRAPH}/oauth/access_token?${q}`);
  if (!t.access_token) throw new Error("meta long-lived token failed: no token");
  return { access: t.access_token, expiresAt: expiry(t.expires_in, now) };
}

interface Page {
  id: string;
  name?: string;
  access_token?: string;
  picture?: { data?: { url?: string } };
  instagram_business_account?: { id: string; username?: string; profile_picture_url?: string };
}

// ---- Publishing (Phase 3) ----
// Everything goes out with the Page's own token (a Facebook account's tokens.access, saved by exchange()).
// Page id: tokens.extra.pageId when present, else GET /me with the page token (a page token's /me is the Page).
// remoteRef (videos only, which Facebook processes asynchronously): "video:<video id>" or "reel:<video id>". status()
// only reads that video, so calling it again and again never creates anything.

type Failure = Extract<PublishResult, { ok: false }>;
class Refused extends Error {
  constructor(readonly result: Failure) {
    super(result.error);
  }
}

const RETRY_CODES = new Set([1, 2, 4, 17, 32, 341, 613]);
const AUTH_CODES = new Set([102, 190, 10]);
// Never Meta's message (it can echo tokens or our media URLs): the code only.
function refusal(status: number, err?: { code?: number }): Failure {
  const code = err?.code;
  if (code !== undefined && RETRY_CODES.has(code)) return { ok: false, retryable: true, error: `O Facebook limitou as publicações por agora (código ${code}). Vamos tentar de novo.` };
  if (code !== undefined && (AUTH_CODES.has(code) || (code >= 200 && code < 300))) return { ok: false, retryable: false, error: `O Facebook recusou o acesso a esta Página (código ${code}). Reconectar a conta.` };
  if (status >= 500) return { ok: false, retryable: true, error: `O Facebook está instável (HTTP ${status}). Vamos tentar de novo.` };
  return { ok: false, retryable: false, error: `O Facebook recusou a publicação (${code !== undefined ? `código ${code}` : `HTTP ${status}`}).` };
}

// The call that creates the post: a lost answer, a 5xx or Meta's "unknown error" (code 1/2) may still have posted, so
// retrying could post twice. The owner checks the Page instead.
const UNCONFIRMED: Failure = { ok: false, retryable: false, error: "Facebook: a rede não confirmou a publicação. Confira na rede antes de tentar de novo." };

async function fb<T>(token: string, path: string, form?: Record<string, string>, final = false): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`${GRAPH}${path}`, form ? { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: new URLSearchParams(form) } : bearer(token));
  } catch {
    throw new Refused(final ? UNCONFIRMED : { ok: false, retryable: true, error: "Sem conexão com o Facebook. Vamos tentar de novo." });
  }
  const body = (await r.json().catch(() => ({}))) as T & { error?: { code?: number } };
  if (!r.ok || body.error) {
    const code = body.error?.code;
    throw new Refused(final && (r.status >= 500 || code === 1 || code === 2) ? UNCONFIRMED : refusal(r.status, body.error));
  }
  return body;
}

async function pageIdOf(tokens: TokenSet): Promise<string> {
  return tokens.extra?.pageId || (await fb<{ id: string }>(tokens.access, "/me?fields=id")).id;
}

// Video permalinks come back relative ("/page/videos/1/").
const abs = (link: string | undefined, id: string) => (!link ? `https://www.facebook.com/${id}` : link.startsWith("/") ? `https://www.facebook.com${link}` : link);

// The post already exists here: a failed permalink read must never turn into a retry (that would post twice).
async function done(token: string, id: string): Promise<PublishResult> {
  const link = await fb<{ permalink_url?: string }>(token, `/${id}?fields=permalink_url`).then((p) => p.permalink_url, () => undefined);
  return { ok: true, externalId: id, url: abs(link, id) };
}

async function publishPage(v: PostVariant, media: MediaUrl[], tokens: TokenSet): Promise<PublishResult> {
  const t = tokens.access;
  const page = await pageIdOf(tokens);
  const video = media.find((m) => m.mime.startsWith("video/"));

  if (video && v.options.kind === "reel") {
    // Page Reels: start gives a video id, the file is pulled from our URL by rupload, finish publishes it.
    const { video_id } = await fb<{ video_id: string }>(t, `/${page}/video_reels`, { upload_phase: "start" });
    // Fixed origin instead of the returned upload_url, so the token only ever goes to Meta.
    const up = await fetch(`https://rupload.facebook.com/video-upload/v26.0/${video_id}`, { method: "POST", headers: { Authorization: `OAuth ${t}`, file_url: video.url } }).catch(() => null);
    if (!up?.ok) throw new Refused(up ? refusal(up.status, ((await up.json().catch(() => ({}))) as { error?: { code?: number } }).error) : { ok: false, retryable: true, error: "Sem conexão com o Facebook. Vamos tentar de novo." });
    await fb(t, `/${page}/video_reels`, { upload_phase: "finish", video_id, video_state: "PUBLISHED", description: v.caption }, true);
    return { ok: "pending", remoteRef: `reel:${video_id}` };
  }
  if (video) {
    const { id } = await fb<{ id: string }>(t, `/${page}/videos`, { file_url: video.url, description: v.caption }, true);
    return { ok: "pending", remoteRef: `video:${id}` };
  }
  if (media.length === 1) {
    const p = await fb<{ id: string; post_id?: string }>(t, `/${page}/photos`, { url: media[0].url, caption: v.caption }, true);
    return done(t, p.post_id ?? p.id);
  }
  const form: Record<string, string> = { message: v.caption };
  // Unpublished uploads are invisible: a failure partway leaves no post behind, so a retry is safe.
  for (const [i, m] of media.entries()) {
    const { id } = await fb<{ id: string }>(t, `/${page}/photos`, { url: m.url, published: "false" });
    form[`attached_media[${i}]`] = JSON.stringify({ media_fbid: id });
  }
  const { id } = await fb<{ id: string }>(t, `/${page}/feed`, form, true);
  return done(t, id);
}

interface VideoStatus {
  status?: { video_status?: string; processing_phase?: { status?: string }; publishing_phase?: { status?: string } };
  permalink_url?: string;
  post_id?: string;
}
async function videoStatus(remoteRef: string, tokens: TokenSet): Promise<PublishResult> {
  const m = /^(video|reel):(\d+)$/.exec(remoteRef);
  if (!m) return { ok: false, retryable: false, error: "Referência de vídeo do Facebook inválida." };
  const s = await fb<VideoStatus>(tokens.access, `/${m[2]}?fields=status,permalink_url,post_id`);
  const st = s.status ?? {};
  if (st.video_status === "error" || st.processing_phase?.status === "error" || st.publishing_phase?.status === "error")
    return { ok: false, retryable: false, error: "O Facebook não conseguiu processar o vídeo. Confira o arquivo e publique de novo." };
  const published = !st.publishing_phase?.status || st.publishing_phase.status === "complete";
  if (st.video_status !== "ready" || !published) return { ok: "pending", remoteRef };
  return { ok: true, externalId: s.post_id ?? m[2], url: abs(s.permalink_url, m[2]) };
}

const settle = async (run: () => Promise<PublishResult>): Promise<PublishResult> => {
  try {
    return await run();
  } catch (e) {
    if (e instanceof Refused) return e.result;
    throw e;
  }
};

export const facebook: NetworkAdapter = {
  network: "facebook",

  // The configuration carries the permissions and the asset picker, so no scope.
  authUrl(env, state, redirect) {
    const { id } = app(env);
    if (!id) throw new Error("facebook: META_IG_APP_ID is not set");
    if (!env.META_HUB_LOGIN_CONFIG_ID) throw new Error("facebook: META_HUB_LOGIN_CONFIG_ID is not set");
    return authorizeUrl(id, redirect, state, env.META_HUB_LOGIN_CONFIG_ID);
  },

  async exchange(env, code, redirect) {
    const now = Date.now();
    const { id, secret } = app(env);
    if (!id || !secret) throw new Error("facebook: META_IG_APP_ID / META_APP_SECRET are not set");
    const q = new URLSearchParams({ client_id: id, client_secret: secret, redirect_uri: redirect, code });
    const short = await meta<Token>("exchange", `${GRAPH}/oauth/access_token?${q}`);
    if (!short.access_token) throw new Error("meta exchange failed: no token");
    const tokens = await longLived(env, short.access_token, now);

    const perms = await meta<{ data?: { permission: string; status: string }[] }>("permissions", `${GRAPH}/me/permissions`, bearer(tokens.access));
    const scopes = (perms.data ?? []).filter((p) => p.status === "granted").map((p) => p.permission);

    // Page tokens read with a long-lived user token have no expiry. Field expansion gets the linked Instagram account
    // in the same call (one call per 100 Pages instead of one per Page).
    const fields = "id,name,access_token,picture{url},instagram_business_account{id,username,profile_picture_url}";
    const pages: Page[] = [];
    let next: string | undefined = `${GRAPH}/me/accounts?${new URLSearchParams({ fields, limit: "100" })}`;
    for (let i = 0; next && i < 10; i++) {
      const res: { data?: Page[]; paging?: { next?: string } } = await meta("pages", next, bearer(tokens.access));
      pages.push(...(res.data ?? []));
      // The Authorization header goes with the next request: only ever to Meta's own Graph origin.
      next = res.paging?.next && graphOnly(res.paging.next);
    }

    const accounts: AccountDraft[] = [];
    for (const p of pages) {
      if (!p.access_token) continue; // a Page shared without a task that issues a token can't publish
      const pageTokens: TokenSet = { access: p.access_token, expiresAt: null };
      accounts.push({ network: "facebook", externalId: p.id, name: p.name ?? p.id, avatarUrl: p.picture?.data?.url ?? null, scopes, tokenExpiresAt: null, tokens: pageTokens });
      const ig = p.instagram_business_account;
      if (ig?.id) {
        accounts.push({
          network: "instagram",
          externalId: ig.id,
          name: ig.username ?? ig.id,
          avatarUrl: ig.profile_picture_url ?? null,
          scopes,
          tokenExpiresAt: null,
          tokens: { ...pageTokens, extra: { pageId: p.id } },
        });
      }
    }
    return { tokens, accounts };
  },

  // Page tokens (expiresAt null) don't expire; a user token is re-exchanged while it is still valid.
  async refresh(env, tokens) {
    if (tokens.expiresAt === null) return tokens;
    if (tokens.expiresAt <= Date.now()) return null;
    try {
      return await longLived(env, tokens.access, Date.now());
    } catch (e) {
      if (/code 190$/.test((e as Error).message)) return null;
      throw e;
    }
  },

  // A user token revokes the app's grant. A page token has no /me/permissions (Meta refuses, swallowed): removing one
  // Page from Ecoa must not cut every other Page of the same login. Network failures still throw.
  async disconnect(_env, tokens) {
    await fetch(`${GRAPH}/me/permissions`, { method: "DELETE", ...bearer(tokens.access) });
  },

  publish: (_env, v, media, tokens) => settle(() => publishPage(v, media, tokens)),
  status: (_env, remoteRef, tokens) => settle(() => videoStatus(remoteRef, tokens)),
  insights: later("insights"),
};
