// LinkedIn adapter: the owner's personal profile only (plan D3). App products: "Sign In with LinkedIn using OpenID
// Connect" (openid, profile) and "Share on LinkedIn" (w_member_social).
// Docs: https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow
//       https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/sign-in-with-linkedin-v2
//       https://learn.microsoft.com/en-us/linkedin/shared/authentication/programmatic-refresh-tokens
// Errors carry the HTTP status and LinkedIn's error code only: never a token, code or secret.
import type { HubEnv, NetworkAdapter, TokenSet } from "../types";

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

const notYet = (what: string) => () => Promise.reject(new Error(`LinkedIn ${what} not implemented yet`));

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

  publish: notYet("publish"), // Phase 3
  status: notYet("status"), // Phase 3
  insights: notYet("insights"), // Phase 4
};
