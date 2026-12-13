// Shared contracts for the Hub (publishing, analytics, accounts). Owned by the orchestrator: parallel tasks build
// against these and never edit this file. See docs/hub/plan.md, "Contracts".
import type { Env } from "../setter";

export type Network = "instagram" | "facebook" | "linkedin";
export const NETWORKS: readonly Network[] = ["instagram", "facebook", "linkedin"];

export type AccountStatus = "ok" | "reconnect" | "limited";

export interface Workspace {
  id: string;
  name: string;
  color: string; // #rrggbb
  createdAt: number;
}

export interface SocialAccount {
  id: string;
  workspaceId: string;
  network: Network;
  externalId: string;
  name: string;
  avatarUrl: string | null;
  status: AccountStatus;
  scopes: string[];
  tokenExpiresAt: number | null;
  dmEngine: boolean; // FewChat's own Instagram account: token lives in settings.ig_token
}

export interface TokenSet {
  access: string;
  refresh?: string;
  expiresAt: number | null;
  refreshExpiresAt?: number | null;
  extra?: Record<string, string>; // e.g. pageId, pageToken
}

export interface MediaInfo {
  key: string; // R2 object key
  mime: string;
  bytes: number;
  width?: number;
  height?: number;
  durationMs?: number;
}

export interface MediaUrl extends MediaInfo {
  url: string; // time-limited URL a network can fetch
  expiresAt: number;
}

export interface PostVariant {
  id: string;
  postId: string;
  accountId: string;
  caption: string;
  mediaKeys: string[];
  options: Record<string, unknown>; // network-specific fields
}

export type PublishResult =
  | { ok: true; externalId: string; url?: string }
  | { ok: "pending"; remoteRef: string } // e.g. Instagram container id: poll with status()
  | { ok: false; retryable: boolean; error: string };

export interface InsightRow {
  kind: "account" | "post";
  refId: string; // account id or variant id
  day: string; // YYYY-MM-DD, owner's local day
  metrics: Record<string, number>;
}

export interface NetworkAdapter {
  network: Network;
  authUrl(env: HubEnv, state: string, redirect: string): string;
  exchange(env: HubEnv, code: string, redirect: string): Promise<{ tokens: TokenSet; accounts: AccountDraft[] }>;
  refresh(env: HubEnv, tokens: TokenSet): Promise<TokenSet | null>; // null = owner must reconnect
  disconnect(env: HubEnv, tokens: TokenSet): Promise<void>;
  publish(env: HubEnv, v: PostVariant, media: MediaUrl[], tokens: TokenSet): Promise<PublishResult>;
  status(env: HubEnv, remoteRef: string, tokens: TokenSet): Promise<PublishResult>;
  insights(env: HubEnv, account: SocialAccount, tokens: TokenSet, since: number): Promise<InsightRow[]>;
}

// What exchange() returns per account found (one login can return several Pages).
export type AccountDraft = Pick<SocialAccount, "network" | "externalId" | "name" | "avatarUrl" | "scopes" | "tokenExpiresAt"> & {
  metaUserId?: string; // who connected it (Meta only), so removing the app can erase the token
  tokens?: TokenSet; // per-account tokens (a Facebook Page's own token); falls back to the login's tokens
};

// Message on the publish queue (Phase 3).
export interface PublishJob {
  kind: "publish";
  variantId: string;
  publishKey: string;
  attempt: number;
}

// DM metrics the Hub shows next to network analytics (src/hub/engine.ts, reusing src/home.ts).
export interface DmMetrics {
  from: number; // ms epoch, inclusive
  to: number; // ms epoch, exclusive
  messagesIn: number; // messages received from leads
  people: number; // distinct people who messaged
  newContacts: number;
  reach: number; // people an automation DM was sent to
  opened: number; // floor: read receipts only
  clicked: number;
  replyRate: number; // 0..1
  ctr: number; // 0..1, clicked / reach
}

export interface HubEnv extends Env {
  HUB_TOKEN_KEY?: string; // base64 of 32 random bytes: seals social tokens (src/hub/crypto.ts)
  MEDIA?: R2Bucket; // Phase 3
  PUBLISH_QUEUE?: Queue<PublishJob>; // Phase 3
  // Meta: the same app as FewChat (META_IG_APP_ID / META_APP_SECRET), with its own Facebook Login for Business
  // configuration that asks for the publishing and insights permissions.
  META_HUB_LOGIN_CONFIG_ID?: string;
  // Instagram API with Instagram Login (the Instagram product of the same Meta app): Instagram accounts without a Page.
  INSTAGRAM_APP_ID?: string;
  INSTAGRAM_APP_SECRET?: string;
  LINKEDIN_CLIENT_ID?: string;
  LINKEDIN_CLIENT_SECRET?: string;
  // Direct browser uploads to the media bucket (R2's S3 API, presigned PUT): src/hub/media.ts.
  R2_ACCOUNT_ID?: string;
  R2_BUCKET?: string; // <worker name>-media
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
}

// Phase 3: posts. A post is written once; a variant is that post on one account.
export type PostStatus = "draft" | "scheduled" | "publishing" | "published" | "partial" | "failed";
export type VariantStatus = "draft" | "scheduled" | "queued" | "publishing" | "published" | "failed";

// Largest file the console uploads (R2 presigned PUT, one request). Networks have their own, smaller limits (validate.ts).
export const MAX_UPLOAD_BYTES = 1024 * 1024 * 1024; // 1 GB
// How long a signed media link that a network fetches stays valid.
export const MEDIA_URL_TTL_MS = 6 * 60 * 60 * 1000;
