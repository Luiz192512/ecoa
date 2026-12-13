// Instagram API with Instagram Login (graph.instagram.com): professional accounts without a Facebook Page.
// OAuth, refresh and disconnect; publish/status (Phase 3) for every Instagram account, including the ones a Facebook
// login returns (Page-linked, Facebook token) and the DM account; insights in Phase 4.
// Docs: developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/business-login,
// .../instagram-platform/reference/access_token, .../instagram-platform/reference/refresh_access_token,
// .../instagram-platform/content-publishing.
// FewChat's DM account may come back here too (same user_id as settings.ig_account_id): it is returned like any other;
// accounts.ts keeps its dm_engine flag, and FewChat's settings are never touched from this file.
import type { AccountDraft, HubEnv, InsightRow, MediaUrl, NetworkAdapter, PublishResult, SocialAccount, TokenSet } from "../types";

const IG_GRAPH = "https://graph.instagram.com/v26.0";
const FB_GRAPH = "https://graph.facebook.com/v26.0";
export const SCOPES = [
  "instagram_business_basic",
  "instagram_business_content_publish",
  "instagram_business_manage_insights",
  "instagram_business_manage_comments",
];
const DAY_MS = 24 * 60 * 60 * 1000;
const LONG_LIVED_MS = 60 * DAY_MS;

function app(env: HubEnv): { id: string; secret: string } {
  if (!env.INSTAGRAM_APP_ID || !env.INSTAGRAM_APP_SECRET) throw new Error("instagram: INSTAGRAM_APP_ID and INSTAGRAM_APP_SECRET must be set");
  return { id: env.INSTAGRAM_APP_ID, secret: env.INSTAGRAM_APP_SECRET };
}

type MetaError = { error?: { message?: string; code?: number } | string; error_message?: string; code?: number };

// Step, status and Meta's numeric code only: Meta's message text can echo request values (code, tokens, secret),
// so it never reaches an Error or a log.
function fail(step: string, status: number, body: MetaError): Error {
  const code = typeof body.error === "object" ? body.error.code : body.code;
  return new Error(`instagram ${step}: HTTP ${status}${typeof code === "number" ? ` code ${code}` : ""}`);
}

const json = async <T>(r: Response): Promise<T> => (await r.json().catch(() => ({}))) as T;
const expiry = (now: number, s?: number) => (typeof s === "number" && s > 0 ? now + s * 1000 : null);

// ---- Publishing (content publishing API: container, then media_publish). Same paths on both hosts.

// Thrown by call(): Meta's code and HTTP status only, never its message or the URL (they can echo tokens).
class GraphError extends Error {
  constructor(
    readonly http: number,
    readonly code?: number,
  ) {
    super(`instagram graph: HTTP ${http}${code !== undefined ? ` code ${code}` : ""}`);
  }
}

// A Facebook token (Unified login, or a Page token from the Hub's Facebook login) only works on graph.facebook.com
// with the account's own id; an Instagram Login token ("IG...") on graph.instagram.com with "me". See src/meta.ts.
const fbToken = (t: TokenSet) => t.access.startsWith("EA");

async function call<T>(tokens: TokenSet, path: string, form?: Record<string, string>): Promise<T> {
  const init: RequestInit = { headers: { Authorization: `Bearer ${tokens.access}` } };
  if (form) Object.assign(init, { method: "POST", body: new URLSearchParams(form) });
  const r = await fetch(`${fbToken(tokens) ? FB_GRAPH : IG_GRAPH}${path}`, init);
  const b = await json<T & MetaError>(r);
  if (!r.ok || b.error) throw new GraphError(r.status, typeof b.error === "object" ? b.error.code : b.code);
  return b;
}

// The Instagram user id for the path. Instagram Login: "me". A Facebook token: PostVariant carries no external id and
// the contract stays as is, so it comes from the Page the account is linked to (tokens.extra.pageId, set by
// facebook.ts for Hub accounts and by accounts.loadTokens for the DM account), one lookup per publish. status() reads
// it back from remoteRef, so polling needs no lookup.
async function igUser(tokens: TokenSet): Promise<string> {
  if (!fbToken(tokens)) return "me";
  const pageId = tokens.extra?.pageId;
  if (!pageId) throw new GraphError(400, 190); // no Page known: reconnecting through Facebook stores it
  const p = await call<{ instagram_business_account?: { id?: string } }>(tokens, `/${pageId}?fields=instagram_business_account`);
  if (!p.instagram_business_account?.id) throw new GraphError(400, 190);
  return p.instagram_business_account.id;
}

// One media's container fields. A video alone is a REELS, a carousel child is a VIDEO, a story is STORIES.
function mediaParams(m: MediaUrl, kind: "REELS" | "VIDEO" | "STORIES"): Record<string, string> {
  const p: Record<string, string> = m.mime.startsWith("video/") ? { video_url: m.url, media_type: kind } : { image_url: m.url };
  if (kind === "STORIES") p.media_type = "STORIES";
  return p;
}

async function create(tokens: TokenSet, user: string, params: Record<string, string>): Promise<string> {
  const b = await call<{ id?: string }>(tokens, `/${user}/media`, params);
  if (!b.id) throw new GraphError(502);
  return b.id;
}

const ALREADY_MSG = "Este post já foi publicado no Instagram, mas o Ecoa não guardou o link. Confira no perfil antes de publicar de novo.";
const ALREADY: PublishResult = { ok: false, retryable: false, error: ALREADY_MSG };
// The container already went out (its answer was lost): publish.ts settles it as published, never as a failure.
export const isAlreadyPublished = (error: string) => error === ALREADY_MSG;

function refused(code?: string, detail?: string): PublishResult {
  if (code === "EXPIRED") return { ok: false, retryable: false, error: "O Instagram descartou a mídia preparada (expirou em 24 h). Publique de novo." };
  const n = /\d{4,}/.exec(detail ?? "")?.[0]; // Meta's numeric error code only, never its text
  return { ok: false, retryable: false, error: `O Instagram não conseguiu processar a mídia${n ? ` (código ${n})` : ""}. Confira o formato e o tamanho.` };
}

const RETRY_CODES = new Set([4, 17, 32, 613]);
function failed(e: unknown): PublishResult {
  if (!(e instanceof GraphError)) return { ok: false, retryable: true, error: "Falha de rede ao falar com o Instagram. O Ecoa tenta de novo." };
  if (e.code === 190 || e.http === 401)
    return { ok: false, retryable: false, error: "O Instagram não aceitou mais o acesso desta conta. Reconectar a conta em Contas." };
  if (e.code !== undefined && RETRY_CODES.has(e.code)) return { ok: false, retryable: true, error: "Limite de uso do Instagram atingido. O Ecoa tenta de novo mais tarde." };
  if (e.http >= 500) return { ok: false, retryable: true, error: "O Instagram está instável agora. O Ecoa tenta de novo." };
  if (e.code === 10 || (e.code !== undefined && e.code >= 200 && e.code < 300))
    return { ok: false, retryable: false, error: "Falta permissão para publicar nesta conta. Reconectar a conta em Contas." };
  return { ok: false, retryable: false, error: `O Instagram recusou a publicação${e.code !== undefined ? ` (código ${e.code})` : ""}.` };
}

// ---- Insights (Phase 4). Instagram Platform insights, v26.0:
// account: developers.facebook.com/docs/instagram-platform/api-reference/instagram-user/insights
// media:   developers.facebook.com/docs/instagram-platform/api-reference/instagram-media/insights
// `views` replaced `impressions`/`plays` (v22); `website_clicks` was dropped (v21), `profile_links_taps` is its successor.
// views, total_interactions and profile_links_taps only come as metric_type=total_value (one number for since..until),
// so each local day is one call; reach also answers total_value, so it rides the same call.
// follower_count is new followers per day, not the total: `followers` is the followers_count field, a snapshot for today.

const TZ_OFFSET_MS = 3 * 60 * 60 * 1000; // shortcut: America/Sao_Paulo is a fixed UTC-3 (no DST since 2019); use Intl if Brazil brings DST back
export const localDay = (ms: number) => new Date(ms - TZ_OFFSET_MS).toISOString().slice(0, 10);
const dayStart = (day: string) => Date.parse(`${day}T00:00:00Z`) + TZ_OFFSET_MS;

// Network metric name -> InsightRow metric key.
const ACCOUNT_METRICS: Record<string, string> = { reach: "reach", views: "views", total_interactions: "engagements", profile_links_taps: "clicks" };
const POST_METRICS: Record<string, string> = { views: "views", reach: "reach", likes: "likes", comments: "comments", shares: "shares", saved: "saves" };
// Stories have no likes, comments or saves (and their insights go away after 24 h: the call fails, the row is skipped).
const STORY_METRICS: Record<string, string> = { views: "views", reach: "reach", shares: "shares" };
const LIMIT_CODES = new Set([4, 17, 32, 613, 80002]);

type InsightItem = { name: string; total_value?: { value?: number }; values?: { value?: number }[] };
const valueOf = (d: InsightItem) => (typeof d.total_value?.value === "number" ? d.total_value.value : d.values?.[0]?.value);
const authError = (e: unknown) => e instanceof GraphError && (e.code === 190 || e.http === 401);

export async function instagramInsights(env: HubEnv, account: SocialAccount, tokens: TokenSet, since: number, now = Date.now()): Promise<InsightRow[]> {
  // A Facebook token needs the account's Instagram id (externalId) on graph.facebook.com; Instagram Login uses "me".
  const user = fbToken(tokens) ? account.externalId : "me";
  let limited = false;
  // One insights call per subject; when Meta refuses the batch (a metric this media doesn't have), each metric alone,
  // so one bad metric never loses the rest. Auth throws "auth:"; a rate limit stops every later call and keeps what was read.
  const guard = async <T>(f: () => Promise<T>): Promise<T | null> => {
    if (limited) return null;
    try {
      return await f();
    } catch (e) {
      if (authError(e)) throw new Error(`auth: ${(e as Error).message}`);
      if (e instanceof GraphError && e.code !== undefined && LIMIT_CODES.has(e.code)) limited = true;
      return null;
    }
  };
  async function read(path: string, names: Record<string, string>, extra: Record<string, string>): Promise<Record<string, number>> {
    const get = (list: string[]) =>
      guard(async () => {
        const b = await call<{ data?: InsightItem[] }>(tokens, `${path}?${new URLSearchParams({ metric: list.join(","), ...extra })}`);
        const out: Record<string, number> = {};
        for (const d of b.data ?? []) {
          const v = valueOf(d);
          if (names[d.name] && typeof v === "number") out[names[d.name]] = v;
        }
        return out;
      });
    const all = Object.keys(names);
    const whole = await get(all);
    if (whole) return whole;
    const out: Record<string, number> = {};
    for (const m of all) Object.assign(out, await get([m]));
    return out;
  }

  const rows: InsightRow[] = [];
  const today = localDay(now);
  for (let day = localDay(since); day <= today; day = localDay(dayStart(day) + DAY_MS)) {
    const from = dayStart(day);
    const metrics = await read(`/${user}/insights`, ACCOUNT_METRICS, {
      period: "day",
      metric_type: "total_value",
      since: String(Math.floor(from / 1000)),
      until: String(Math.floor(Math.min(from + DAY_MS, now) / 1000)),
    });
    if (day === today) {
      const me = await guard(() => call<{ followers_count?: number }>(tokens, `/${user}?fields=followers_count`));
      if (typeof me?.followers_count === "number") metrics.followers = me.followers_count;
    }
    if (Object.keys(metrics).length) rows.push({ kind: "account", refId: account.id, day, metrics });
  }

  // Lifetime totals of this account's posts published in the window (and a week before it): one snapshot row for today.
  // Only the published parent's id is stored, so carousel children (no insights of their own) are never asked for.
  const { results } = await env.DB
    .prepare("SELECT id, external_id, options FROM hub_variants WHERE account_id = ? AND status = 'published' AND external_id IS NOT NULL AND published_at >= ?")
    .bind(account.id, since - 7 * DAY_MS)
    .all<{ id: string; external_id: string; options: string }>();
  for (const v of results) {
    let story = false;
    try {
      story = (JSON.parse(v.options || "{}") as { kind?: string }).kind === "story";
    } catch {}
    const metrics = await read(`/${v.external_id}/insights`, story ? STORY_METRICS : POST_METRICS, {});
    if (Object.keys(metrics).length) rows.push({ kind: "post", refId: v.id, day: today, metrics });
  }
  return rows;
}

export const instagram: NetworkAdapter = {
  network: "instagram",

  authUrl(env, state, redirect) {
    const { id } = app(env);
    return `https://www.instagram.com/oauth/authorize?${new URLSearchParams({ client_id: id, redirect_uri: redirect, response_type: "code", scope: SCOPES.join(","), state })}`;
  },

  async exchange(env, code, redirect) {
    const { id, secret } = app(env);
    // 1. code -> short-lived token. The docs show { data: [{ access_token, user_id, permissions }] }; older answers are flat.
    const r1 = await fetch("https://api.instagram.com/oauth/access_token", {
      method: "POST",
      body: new URLSearchParams({ client_id: id, client_secret: secret, grant_type: "authorization_code", redirect_uri: redirect, code }),
    });
    type Short = { access_token?: string; user_id?: string | number; permissions?: string | string[] };
    const b1 = await json<Short & { data?: Short[] } & MetaError>(r1);
    const short = b1.data?.[0] ?? b1;
    if (!r1.ok || !short.access_token) throw fail("code exchange", r1.status, b1);
    const granted = Array.isArray(short.permissions) ? short.permissions : short.permissions?.split(",").filter(Boolean);

    // 2. short-lived -> long-lived (60 days). Server-side only: it carries the app secret.
    const r2 = await fetch(`https://graph.instagram.com/access_token?${new URLSearchParams({ grant_type: "ig_exchange_token", client_secret: secret, access_token: short.access_token })}`);
    const long = await json<{ access_token?: string; expires_in?: number } & MetaError>(r2);
    if (!r2.ok || !long.access_token) throw fail("long-lived token", r2.status, long);
    const now = Date.now();
    const tokens: TokenSet = { access: long.access_token, expiresAt: expiry(now, long.expires_in), extra: { issuedAt: String(now) } };

    // 3. The account: user_id is the professional account id (the one webhooks and settings.ig_account_id use).
    const r3 = await fetch(`${IG_GRAPH}/me?fields=id,user_id,username,profile_picture_url`, { headers: { Authorization: `Bearer ${tokens.access}` } });
    const me = await json<{ id?: string; user_id?: string | number; username?: string; profile_picture_url?: string } & MetaError>(r3);
    if (!r3.ok || !me.user_id) throw fail("profile", r3.status, me);
    const account: AccountDraft = {
      network: "instagram",
      externalId: String(me.user_id),
      name: me.username ? `@${me.username}` : String(me.user_id),
      avatarUrl: me.profile_picture_url ?? null,
      scopes: granted?.length ? granted : SCOPES,
      tokenExpiresAt: tokens.expiresAt,
      // Meta doesn't say which of its ids the removal callbacks name, so all of them are kept.
      metaUserId: [...new Set([me.id, me.user_id, short.user_id].filter(Boolean).map(String))].join(","),
    };
    return { tokens, accounts: [account] };
  },

  // Meta refreshes a long-lived token only when it is at least 24 h old and not expired (business-login docs).
  async refresh(_env, tokens) {
    const now = Date.now();
    if (tokens.expiresAt !== null && tokens.expiresAt <= now) return null;
    // issuedAt is set by exchange/refresh; without it, derive it from the 60-day lifetime.
    const issued = Number(tokens.extra?.issuedAt) || (tokens.expiresAt !== null ? tokens.expiresAt - LONG_LIVED_MS : 0);
    if (now - issued < DAY_MS) return tokens;
    const r = await fetch(`https://graph.instagram.com/refresh_access_token?${new URLSearchParams({ grant_type: "ig_refresh_token", access_token: tokens.access })}`);
    const b = await json<{ access_token?: string; expires_in?: number } & MetaError>(r);
    if (r.ok && b.access_token) return { ...tokens, access: b.access_token, expiresAt: expiry(now, b.expires_in), extra: { ...tokens.extra, issuedAt: String(now) } };
    if ((typeof b.error === "object" ? b.error.code : b.code) === 190) return null; // invalid or expired token: owner reconnects
    throw fail("refresh", r.status, b);
  },

  // Instagram Login has no token revoke endpoint: the owner removes the app in Instagram settings. Dropping the
  // sealed token is the caller's job, so there is nothing to call here.
  async disconnect() {},

  // Creates the container(s) and stops: media_publish waits for status(), since videos process for a while.
  async publish(_env, v, media, tokens) {
    if (media.length === 0) return { ok: false, retryable: false, error: "O Instagram exige ao menos uma imagem ou vídeo." };
    try {
      const user = await igUser(tokens);
      const story = v.options?.kind === "story";
      const pending = (id: string): PublishResult => ({ ok: "pending", remoteRef: `c:${user}:${id}` });
      if (media.length === 1 || story) {
        const p = mediaParams(media[0], story ? "STORIES" : "REELS");
        if (!story && v.caption) p.caption = v.caption; // a story has no caption
        return pending(await create(tokens, user, p));
      }
      // shortcut: the children are not polled before the parent is created; Meta can refuse a parent whose video
      // children are still processing (mapped like any refusal). Upgrade: return pending on the children, build the parent in status().
      const children: string[] = [];
      for (const m of media) children.push(await create(tokens, user, { ...mediaParams(m, "VIDEO"), is_carousel_item: "true" }));
      const parent: Record<string, string> = { media_type: "CAROUSEL", children: children.join(",") };
      if (v.caption) parent.caption = v.caption;
      return pending(await create(tokens, user, parent));
    } catch (e) {
      return failed(e);
    }
  },

  // remoteRef "c:<ig user id or me>:<container id>". Publishes once the container is FINISHED; safe to call again.
  async status(_env, remoteRef, tokens) {
    const m = /^c:([^:]+):(\d+)$/.exec(remoteRef);
    if (!m) return { ok: false, retryable: false, error: "Referência de publicação do Instagram inválida." };
    const [, user, container] = m;
    try {
      const st = await call<{ status_code?: string; status?: string }>(tokens, `/${container}?fields=status_code,status`);
      if (st.status_code === "IN_PROGRESS") return { ok: "pending", remoteRef };
      if (st.status_code === "PUBLISHED") return ALREADY;
      if (st.status_code !== "FINISHED") return refused(st.status_code, st.status);
      let id: string | undefined;
      try {
        id = (await call<{ id?: string }>(tokens, `/${user}/media_publish`, { creation_id: container })).id;
      } catch (e) {
        // A publish that went through while its answer was lost: Meta refuses the container the second time.
        const again = await call<{ status_code?: string }>(tokens, `/${container}?fields=status_code`).catch(() => null);
        if (again?.status_code === "PUBLISHED") return ALREADY;
        throw e;
      }
      if (!id) return ALREADY; // accepted without an id: never risk a second post
      // The post is live: a failed permalink lookup must not make the pipeline publish again.
      const link = await call<{ permalink?: string }>(tokens, `/${id}?fields=permalink`).catch(() => null);
      return link?.permalink ? { ok: true, externalId: id, url: link.permalink } : { ok: true, externalId: id };
    } catch (e) {
      return failed(e);
    }
  },
  insights: (env, account, tokens, since) => instagramInsights(env, account, tokens, since),
};
