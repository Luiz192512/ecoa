// Instagram API with Instagram Login (graph.instagram.com): professional accounts without a Facebook Page.
// OAuth, refresh and disconnect now; publish/status in Phase 3; insights in Phase 4.
// Docs: developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/business-login,
// .../instagram-platform/reference/access_token, .../instagram-platform/reference/refresh_access_token.
// FewChat's DM account may come back here too (same user_id as settings.ig_account_id): it is returned like any other;
// accounts.ts keeps its dm_engine flag, and FewChat's settings are never touched from this file.
import type { AccountDraft, HubEnv, NetworkAdapter, TokenSet } from "../types";

const IG_GRAPH = "https://graph.instagram.com/v26.0";
export const SCOPES = [
  "instagram_business_basic",
  "instagram_business_content_publish",
  "instagram_business_manage_insights",
  "instagram_business_manage_comments",
];
const DAY_MS = 24 * 60 * 60 * 1000;
const LONG_LIVED_MS = 60 * DAY_MS;

const later = (what: string) => () => {
  throw new Error(`instagram: ${what} not implemented yet`);
};

function app(env: HubEnv): { id: string; secret: string } {
  if (!env.INSTAGRAM_APP_ID || !env.INSTAGRAM_APP_SECRET) throw new Error("instagram: INSTAGRAM_APP_ID and INSTAGRAM_APP_SECRET must be set");
  return { id: env.INSTAGRAM_APP_ID, secret: env.INSTAGRAM_APP_SECRET };
}

type MetaError = { error?: { message?: string; code?: number } | string; error_message?: string; code?: number };

// Error text from Meta, with every value we sent (code, tokens, secret) blanked: tokens never reach an Error or a log.
function fail(step: string, status: number, body: MetaError, ...hide: string[]): Error {
  let msg = (typeof body.error === "object" ? body.error.message : body.error_message ?? body.error) ?? "";
  for (const h of hide) if (h) msg = msg.split(h).join("[hidden]");
  const code = typeof body.error === "object" ? body.error.code : body.code;
  return new Error(`instagram ${step}: HTTP ${status}${code ? ` code ${code}` : ""}${msg ? `: ${msg}` : ""}`);
}

const json = async <T>(r: Response): Promise<T> => (await r.json().catch(() => ({}))) as T;
const expiry = (now: number, s?: number) => (typeof s === "number" && s > 0 ? now + s * 1000 : null);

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
    if (!r1.ok || !short.access_token) throw fail("code exchange", r1.status, b1, code, secret);
    const granted = Array.isArray(short.permissions) ? short.permissions : short.permissions?.split(",").filter(Boolean);

    // 2. short-lived -> long-lived (60 days). Server-side only: it carries the app secret.
    const r2 = await fetch(`https://graph.instagram.com/access_token?${new URLSearchParams({ grant_type: "ig_exchange_token", client_secret: secret, access_token: short.access_token })}`);
    const long = await json<{ access_token?: string; expires_in?: number } & MetaError>(r2);
    if (!r2.ok || !long.access_token) throw fail("long-lived token", r2.status, long, short.access_token, secret);
    const now = Date.now();
    const tokens: TokenSet = { access: long.access_token, expiresAt: expiry(now, long.expires_in), extra: { issuedAt: String(now) } };

    // 3. The account: user_id is the professional account id (the one webhooks and settings.ig_account_id use).
    const r3 = await fetch(`${IG_GRAPH}/me?fields=user_id,username,profile_picture_url`, { headers: { Authorization: `Bearer ${tokens.access}` } });
    const me = await json<{ user_id?: string | number; username?: string; profile_picture_url?: string } & MetaError>(r3);
    if (!r3.ok || !me.user_id) throw fail("profile", r3.status, me, tokens.access);
    const account: AccountDraft = {
      network: "instagram",
      externalId: String(me.user_id),
      name: me.username ? `@${me.username}` : String(me.user_id),
      avatarUrl: me.profile_picture_url ?? null,
      scopes: granted?.length ? granted : SCOPES,
      tokenExpiresAt: tokens.expiresAt,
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
    throw fail("refresh", r.status, b, tokens.access);
  },

  // Instagram Login has no token revoke endpoint: the owner removes the app in Instagram settings. Dropping the
  // sealed token is the caller's job, so there is nothing to call here.
  async disconnect() {},

  publish: later("publish"),
  status: later("status"),
  insights: later("insights"),
};
