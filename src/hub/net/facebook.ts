// Facebook Login for Business on FewChat's own Meta app, with the Hub's own configuration (META_HUB_LOGIN_CONFIG_ID,
// a "User access token" configuration). One login returns every Page the owner shared, each with its own page token,
// and every Instagram professional account linked to those Pages (published through the Page's token).
// Publish/status come in Phase 3, insights in Phase 4.
import { authorizeUrl } from "../../meta";
import type { AccountDraft, HubEnv, NetworkAdapter, TokenSet } from "../types";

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

  publish: later("publish"),
  status: later("status"),
  insights: later("insights"),
};
