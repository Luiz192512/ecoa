# Ecoa Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task by task. Detailed step lists (failing test, run, implement, run, commit) are written per phase at the start of that phase, after the owner's decisions below; this document fixes the architecture, contracts, task board and file ownership.

**Goal:** Turn FewChat (single-account Instagram DM automation) into Ecoa: one self-hosted console that publishes to Instagram, Facebook Pages and a LinkedIn personal profile, shows analytics for every account, and keeps FewChat's DM automation on one Instagram account.

**Architecture:** Cloudflare Workers + D1 + R2 + Queues + Cron, server-rendered HTML from TypeScript (no frontend framework), same as FewChat. New features live in new modules under `src/hub/` behind a `NetworkAdapter` seam; FewChat files are edited only where account scoping requires it, to keep `git merge upstream/main` practical.

**Tech Stack:** TypeScript, Cloudflare Workers, D1 (SQLite), R2, Queues, Cron Triggers, Durable Object `LiveHub`, Vitest with `test/d1shim.ts` (node:sqlite).

**Spec:** `prompts/social-hub-fewchat-fork.md` (v4) in the parent workspace, plus the owner's decisions recorded below.

## Baseline (2026-12-07)

- Upstream commit `5633d16` (FewChat 2026.12.03-aa3f0a1), branch `hub`, remote `upstream`.
- `npm test`: 26 test files, 326 tests passed.

## Global Constraints

- Official APIs only; no scraping, unofficial endpoints or browser automation against networks.
- UI text in pt-BR; code, identifiers, commits, docs in English. No em dash or en dash anywhere.
- No secrets in code, logs, errors, commits, agent briefs or snapshots; secrets via `wrangler secret`.
- Migrations forward-only, data-preserving, new `.sql` file in `migrations/`, tested via `test/d1shim.ts`.
- Upstream rules (`CLAUDE.md`): edit `templates/` not built `wrangler.jsonc`/`src/brand.ts`; any new sender calls `markOutgoing` before the Send API; never send outside the 24h window; test SQL against a real remote D1 before deploy (owner action); no `CREATE TEMP TABLE`, no stray `;`; keep README/docs accurate; note non-obvious findings in `CLAUDE.md`.
- Never push, deploy, or create/modify apps on Meta, TikTok or LinkedIn.

## Code map (from Phase 0 reconnaissance)

| Area | Files | Notes |
|---|---|---|
| Router, webhook, OAuth, queue, cron | `src/index.ts` (fetch 287, route 305, `/meta` 309, auth 166, queue 380, scheduled 386) | Hand-written pathname if-chain |
| Meta client | `src/meta.ts` | `call()` 528 with budget holds; module-level singletons `account` 22, `other` 30, `page` 45 |
| Send path | `src/setter.ts` (sendDraft 208, tick, runSendJobs 397, keepTokenFresh 296) | Queue does no retries (`ackAll`) |
| Comments | `src/comments.ts`, `src/comment_sync.ts` | Retry 12x, 2^n min capped 1h; `HOURLY_BUDGET=700` |
| Flows | `src/flows.ts`, `src/graph.ts`, `src/admin_flows.ts`, `src/flow_editor.ts` | Next-post binding: `lockNextPost` comments.ts:33-59 |
| Metrics | `src/home.ts`, `src/charts.ts` (inline SVG) | Live SQL, no rollups |
| Console | `src/admin.ts` (shell `page()` 89, nav 37), `src/dashboard.ts`, `src/theme.ts` (CSS vars, light/dark), `src/console_pages.ts`, `src/contacts.ts` | English-only, inline strings, `lang="en"` |
| Auth | `src/session.ts` (90-day signed cookie), `ADMIN_PASSWORD`, `REVIEW_PASSWORD` | Owner lock via `ig_account_id` / `IG_HANDLE` |
| Alerts | `src/health.ts` (`alert` ntfy, `logError`, `cronStep`) | Reusable for publish failures |
| Tests | `test/d1shim.ts`, 26 files, inline seed SQL | Aliases for brand/prompt/knowledge |

## Single-account assumptions (summary; full list in the Phase 0 report)

1. Singleton `settings` rows: `ig_token` read at ~25 sites, `ig_account_id`, `ig_user_id`, `page_id`, `page_token`, `meta_hold`, `meta_usage`, watermarks, counters (`schema.sql:41`, `src/db.ts:151-161`).
2. Module-level state in `src/meta.ts:22-48` filled by `login()` (`src/index.ts:93-105`) once per request, queue batch and cron run.
3. No `account_id` column anywhere; `leads` PK is `subscriber_id` (`schema.sql:1-2`).
4. Webhook accepts any `entry.id` (`src/index.ts:46-57`, `src/meta.ts:390-496`): two accounts would mix into one DB.
5. Install-wide uniqueness: one waiting next-post trigger (`src/admin_flows.ts:364-365`), DM keyword owner (`src/graph.ts:358`), welcome flow, ice breakers and menu (`src/flows.ts:742-783`).
6. Owner and UI show one account (`src/index.ts:207-214`, `src/admin.ts:47-75`, `src/console_pages.ts:9-15`, `src/dashboard.ts:614-618`, `src/pages.ts`).
7. Tokens stored in plaintext in D1 `settings`.

## Owner decisions (answered 2026-12-07)

**D1. DM automation on ONE Instagram account only.** FewChat's DM engine stays single-account and its logic unchanged; it runs in the same Worker as the Hub. Every other account (more Instagram accounts, Facebook Pages, LinkedIn) only publishes and shows analytics. Consequences: no second engine install, no engine HTTP API and no webhook guard are needed; the Hub reads DM metrics and binds automations in-process through `src/hub/engine.ts`. Only the DM account's Instagram token comes from FewChat's `settings.ig_token`; other Instagram accounts connect through the Hub's own OAuth for publishing and insights.

**D2. TikTok is out of v1.** Official Content Sharing Guidelines (updated 2026-11-30) list "a utility tool to help upload contents to the account(s) you or your team manages" as not acceptable, and unaudited clients post only `SELF_ONLY`. `Network` has no `tiktok` member in v1.

**D3. LinkedIn: personal profile only** (`w_member_social`, self-serve "Share on LinkedIn", 60-day tokens, reconnect every ~60 days). The company Page "Enz Softwares" is backlog: it needs a separate LinkedIn app with the Community Management API (registered legal organization, verified business email).

**D4. Meta app mode.** Development mode with the owner as an app role user, no App Review (official docs plus upstream `CLAUDE.md` Rules: Standard Access covers an account you own or manage). Verify in practice in Phase 2.

**D5. Translate every FewChat screen to pt-BR** (Inbox, Automations, Contacts, AI, Settings, login, Home), `lang="pt-BR"`. Accepted cost: translated inline strings conflict on upstream updates; resolve keeping the translation and the update's intent.

## Network facts that shape the design (official docs, 2026-12-07)

| | Instagram | Facebook Page | LinkedIn | TikTok (out of v1, reference) |
|---|---|---|---|---|
| Publish flow | container then `media_publish`, poll status 1/min max 5 min | `/{page}/feed`, `/photos`, `/videos` (chunked); `scheduled_publish_time` | `rest/posts` + Images/Videos upload (4 MB parts, finalize) | `creator_info` then `video/init` or `content/init`, poll status |
| Media source | public URL (or resumable upload) | URL or upload | upload to LinkedIn URLs | `PULL_FROM_URL` from a verified domain, or chunked `FILE_UPLOAD` |
| Limits | 100 posts/24h (docs also say 50), 400 containers/24h; JPEG 8 MB, 4:5 to 1.91:1; Reels 3 s to 15 min, 300 MB; caption 2200, 30 hashtags | schedule 10 min to 75 days | per-app and per-member daily quotas, 429; header `Linkedin-Version: 202611` | ~15 posts/day/creator, 6 inits/min; video up to 10 min, 4 GB; caption 2200 |
| Insights | `views` replaces `impressions`; no insights for carousel children; Stories 24h | many Page metrics deprecated (2025-11, 2026-06); use `page_media_view`, `page_follows` | org share/follower stats rolling 12 months; member post analytics needs approval | `user.info.stats`, `video.list` public videos |
| Tokens | IG Login 60 days, refresh after 24h | Page token from long-lived user token, no expiry | 60 days, reconsent | access 2h, refresh 180 days, rotating |

Doc URLs are listed in the Phase 0 report. Conflicting values (IG 100 vs 50 posts, FB 75 days vs 6 months) are resolved by calling `content_publishing_limit` at runtime and by validation that uses the stricter value.

## Contracts (landed by the orchestrator before each parallel batch)

```ts
// src/hub/types.ts
export type Network = 'instagram' | 'facebook' | 'linkedin';
export interface SocialAccount { id: string; workspaceId: string; network: Network; externalId: string; name: string; status: 'ok' | 'reconnect' | 'limited'; scopes: string[]; tokenExpiresAt: number | null; }
export interface PostVariant { id: string; postId: string; accountId: string; caption: string; mediaKeys: string[]; options: Record<string, unknown>; }
export interface TokenSet { access: string; refresh?: string; expiresAt: number | null; refreshExpiresAt?: number | null; extra?: Record<string, string>; } // extra: page token, page id
export interface MediaInfo { key: string; mime: string; bytes: number; width?: number; height?: number; durationMs?: number; }
export interface MediaUrl extends MediaInfo { url: string; expiresAt: number; }  // signed R2 URL
export interface InsightRow { kind: 'account' | 'post'; refId: string; day: string; metrics: Record<string, number>; } // refId = account id or variant id, day = YYYY-MM-DD local
export type PublishResult =
  | { ok: true; externalId: string; url?: string }
  | { ok: 'pending'; remoteRef: string }                 // IG container id: poll with status()
  | { ok: false; retryable: boolean; error: string };
export interface NetworkAdapter {
  network: Network;
  authUrl(state: string, redirect: string): string;
  exchange(code: string, redirect: string): Promise<{ tokens: TokenSet; accounts: Omit<SocialAccount, 'id' | 'workspaceId'>[] }>;
  refresh(tokens: TokenSet): Promise<TokenSet | null>;           // null = owner must reconnect
  disconnect(tokens: TokenSet): Promise<void>;                     // revoke where the network supports it
  publish(v: PostVariant, media: MediaUrl[], tokens: TokenSet): Promise<PublishResult>;
  status(remoteRef: string, tokens: TokenSet): Promise<PublishResult>;
  insights(account: SocialAccount, tokens: TokenSet, since: number): Promise<InsightRow[]>;
}
// Publish queue message (queue `<name>-publish`): { kind: 'publish', variantId: string, publishKey: string, attempt: number }
```

Validation lives only in `src/hub/validate.ts` (`validate(network: Network, v: PostVariant, media: MediaInfo[]): string[]`, pt-BR messages, empty = ok, one limits table per network); adapters do not validate.

Also landed in task 1.1: `src/hub/crypto.ts` `seal(plain: string, key: CryptoKey, boundTo: string): Promise<string>` / `open(sealed: string, key: CryptoKey, boundTo: string): Promise<string>` (boundTo = account id, GCM additional data) (AES-GCM, key from secret `HUB_TOKEN_KEY`); `src/hub/accounts.ts` repository (`listAccounts(db, workspaceId?)`, `getAccount`, `saveAccount(db, a, tokens, key)`, `loadTokens(db, id, key)`, `setStatus`); `src/hub/net/index.ts` adapter registry `adapters: Record<Network, NetworkAdapter>` (stubs until Phase 2); `src/hub/routes.ts` route table with every path reserved up front so later tasks only fill handlers:

| Route | Phase |
|---|---|
| `/hub`, `/hub/workspaces` (GET, POST create/rename) | 1 |
| `/hub/accounts`, `/hub/oauth/:network/start`, `/hub/oauth/:network/callback`, `/hub/accounts/:id/disconnect` | 2 |
| `/hub/compose`, `/hub/posts/:id`, `/hub/calendar`, `/hub/media/upload-url` | 3 |
| `/hub/analytics` | 4 |

## D1 schema changes

| Phase | Migration | Tables / columns |
|---|---|---|
| 1 | `migrations/hub_1_accounts.sql` | `hub_workspaces(id, name, color, created_at)`; `hub_accounts(id, workspace_id, network, external_id, name, avatar_url, status, scopes, token_sealed, token_expires_at, dm_engine_url, created_at, UNIQUE(network, external_id))` |
| 3 | `migrations/hub_3_posts.sql` | `hub_posts(id, workspace_id, status, scheduled_at, created_at, updated_at)`; `hub_variants(id, post_id, account_id, caption, options, status, remote_ref, external_id, url, error, attempts, publish_key UNIQUE, published_at)` (`remote_ref` saved before the final publish call, so a retry polls `status()` instead of posting again); `hub_media(key, post_id, mime, bytes, width, height, duration_ms)`; `hub_post_automations(variant_id, trigger_id)` |
| 4 | `migrations/hub_4_insights.sql` | `hub_account_daily(account_id, day, followers, reach, views, engagements, clicks, PRIMARY KEY(account_id, day))`; `hub_post_daily(variant_id, day, views, reach, likes, comments, shares, saves, clicks, PRIMARY KEY(variant_id, day))` |

FewChat tables are unchanged. The existing Instagram account becomes the first `hub_accounts` row: the migration inserts it with `INSERT OR IGNORE` and no token (SQL cannot encrypt); on the first request the runtime seals `settings.ig_token` into `token_sealed`. Resource names (`fewchat` D1, `fewchat-send`, `_fewchat_migrations`) never change.

## Task board

Model tiers: H = haiku, S = sonnet, O = opus. Each writer runs in its own worktree and owns only the files listed. Infra files (`templates/wrangler.jsonc`, `scripts/setup.mjs`, `.env.example`, the `queue()` and `scheduled()` dispatch in `src/index.ts`) belong only to the orchestrator infra tasks (x.0), never to a parallel agent. UI tasks (2.2, 3.5, 4.3) start only after the owner approves the design artifact (1.5).

| Phase | Task | Agent / model | Owns | Parallel with |
|---|---|---|---|---|
| 1 | 1.1 Contracts: `types.ts`, `crypto.ts`, `accounts.ts`, `net/index.ts`, `routes.ts` table (see Contracts) + tests | orchestrator / O | `src/hub/{types,crypto,accounts,routes}.ts`, `src/hub/net/index.ts`, one route hook in `src/index.ts` | none (lands first) |
| 1 | 1.2 Migration `hub_1_accounts.sql`, runtime token sealing of the existing IG account | sql-pro / S | `migrations/hub_1_accounts.sql`, `src/hub/seed.ts`, `test/hub_accounts.test.ts` | 1.3, 1.5, 1.6 |
| 1 | 1.3 Hub shell (pt-BR), workspace switcher and workspace CRUD (create, rename, color) | backend-developer / S | `src/hub/shell.ts`, `src/hub/ui/workspaces.ts`, tests | 1.2, 1.5, 1.6 |
| 1 | 1.4 Rebrand: UI text and `templates/` brand only; resource names unchanged; LICENSE and notice kept | orchestrator / S | `templates/brand.ts` (or equivalent), `README.md` header | after 1.3 |
| 1 | 1.5 Design track: exploration artifact (emil:prototype), design artifact with the 7 screens and empty/loading/error/limited states, accessibility gate, `Hub` logo; after owner approval `DESIGN.md` + handoff | ui-designer / S, publish by orchestrator | `DESIGN.md`, `docs/hub/design-brief.md` | 1.2, 1.3, 1.6 |
| 1 | 1.6 In-process engine bridge: `dmMetrics(db, from, to)` reusing `src/home.ts` queries, `bindAutomation(db, triggerId, mediaId)` reusing the next-post binding in `src/comments.ts` | backend-developer / S | `src/hub/engine.ts`, `test/hub_engine.test.ts` | 1.2, 1.3, 1.5 |
| 2 | 2.0 Infra: secrets per network + `HUB_TOKEN_KEY` in `.env.example` and setup; refresh cron hook | orchestrator / O | infra files | lands first |
| 2 | 2.1 OAuth + `refresh` + `disconnect` per network (Instagram, Facebook Pages, LinkedIn personal) | backend-developer / S x3 | `src/hub/net/<network>.ts`, tests | each other |
| 2 | 2.2 Contas screen (after design approval) | frontend-developer / S | `src/hub/ui/accounts.ts` | 2.1 |
| 2 | 2.3 Token refresh runner + "Reconectar" status | backend-developer / S | `src/hub/refresh.ts` | after 2.1 |
| 2 | 2.4 Security review of OAuth, callbacks, crypto, scopes | security-auditor / O | read-only; fixes go back to owners | after 2.1 to 2.3 |
| 3 | 3.0 Infra: R2 bucket binding, queue `<name>-publish` + consumer, `queue()` dispatch by `batch.queue`, publish cron hook | orchestrator / O | infra files | lands first |
| 3 | 3.1 Publish pipeline: scheduler, queue consumer, `publish_key`, `remote_ref` + `status()` polling, alerts via `health.ts` | orchestrator / O | `src/hub/publish.ts`, tests | lands after 3.0 |
| 3 | 3.2 `publish()` and `status()` per network | backend-developer / S x3 | `src/hub/net/<network>.ts` publish section | 3.3, 3.4, 3.5 |
| 3 | 3.3 R2 direct upload URL + signed media URLs | backend-developer / S | `src/hub/media.ts` | 3.2 |
| 3 | 3.4 Validation tables per network | typescript-pro / S | `src/hub/validate.ts` | 3.2 |
| 3 | 3.5 Composer and Calendário UI (after design approval) | frontend-developer / S | `src/hub/ui/composer.ts`, `src/hub/ui/calendar.ts` | 3.2 to 3.4 |
| 3 | 3.6 Automation binding: after an IG variant publishes, read `hub_post_automations` and call `bindAutomation` | backend-developer / S | `src/hub/bind.ts`, tests | after 3.1 |
| 4 | 4.0 Infra: insights cron hook | orchestrator / S | infra files | lands first |
| 4 | 4.1 `insights()` per network + runner writing daily snapshots | backend-developer / S x3 | `src/hub/net/<network>.ts` insights section, `src/hub/insights.ts` (runner owned by the IG agent) | 4.2, 4.3 |
| 4 | 4.2 Aggregation: engagement rate, top posts, best time to post from own history | data-analyst / S | `src/hub/analytics.ts` | 4.1 |
| 4 | 4.3 Início and Analytics UI with DM metrics from `dmMetrics` (after design approval) | frontend-developer / S | `src/hub/ui/analytics.ts`, `src/hub/ui/home.ts` | 4.1 |
| 5 | 5.1 Inbox account switcher and filters; Messenger only if Phase 2 confirms it uses the same Meta app and webhook path | backend-developer / S | `src/hub/ui/inbox_switch.ts` | 5.2 |
| 5 | 5.2 break-ui, e2e, improve-ui audit, security-audit | test-automator / S, security-auditor / O | read-only, fix plans | 5.1 |
| 5 | 5.3 pt-BR translation of every FewChat screen (D5), split by file across agents | frontend-developer / S x3 | group A: `src/dashboard.ts`, `src/home.ts`, `src/contacts.ts`; group B: `src/admin_flows.ts`, `src/flow_editor.ts`, `src/graph.ts` messages; group C: `src/admin.ts`, `src/session.ts`, `src/console_pages.ts`, `src/thread_view.ts`, `src/pages.ts` | 5.1, 5.2 |
| 5 | 5.4 Apply fixes from 5.2 | sonnet agents by file | files named in each fix plan | after 5.2 and 5.3 |
| 6 | 6.1 `SETUP.md` pt-BR rewrite; update `README.md`, `docs/HOW-IT-WORKS.md`, `CLAUDE.md` Lab Notes; owner step to apply `hub_*.sql` on remote D1 | technical-writer / S, link check H | those docs | none |

## Review Focus

1. A scheduled post whose token expired between scheduling and publish time: variant goes `failed` with "Reconectar", no retry storm.
2. A queue retry after the network accepted the post but before D1 recorded it: `publish_key` plus a status check prevents a duplicate post.
3. Media larger than the Worker body limit or in a format one network rejects: rejected at validation, before scheduling.
4. Publishing to the DM account must not disturb FewChat: a post published by the Hub on the DM account is the same media FewChat's comment webhooks see; binding sets the trigger's `media_id` directly, so `lockNextPost` never claims a different post.
5. Daylight/timezone: owner schedules in America/Sao_Paulo; stored UTC; calendar renders local time.

## Status (2026-12-13)

Phases 0 to 6 are in `hub`. Open:

- No real post or automation has been run against Instagram, Facebook or LinkedIn yet: the tests mock them.
- Task 5.1 (inbox account switcher) is not built: DMs run on one account (D1). Messenger was not evaluated.
- The screen pass against `DESIGN.md` (preview with hub sample data, 1280 and 375, light and dark) left these differences:
  - The sidebar's brand switcher is hidden below 768 px, as `DESIGN.md` says (the chosen brand's name shows above the title), so on a phone only the Calendário can change brand. Calendar drag and drop needs a mouse; on touch and keyboard the date changes in the post's Editar.
  - Sidebar order and extra items (DMs, Contatos, IA, Marcas, Configurações) stay as FewChat grew them (a test fixes the order). On phones those five sit behind "Mais" in the bottom bar.
  - No loading skeletons: pages are server-rendered. Calendário, Criar post and Contas have no error state of their own and rely on the console's "busy" page.
  - "Limitado pela rede" gives a generic reason, with no number or window: only the account's status is stored.
  - The calendar's "+" per day is 24 px (the grid cell has no room for 44; "Criar post" does the same, without the date).
  - At 1280 the Início network table and the Analytics heatmap scroll sideways inside their cards; the heatmap's best times are also written under it.
  - Body line height is 20 px on hub screens, Caixa de entrada and Automações; the other FewChat screens keep 18 px.
  - Caixa de entrada still differs: no "Conta" select (task 5.1; a note stands in); status, stage and tag filters sit under the three tabs; "Pausar IA" has no pause icon; the Post in the origin fields has its caption only for posts Ecoa published ("Publicado fora do Ecoa" otherwise); the send button shows only once there is text.
  - Automações still differs: the FewChat tabs (Minhas automações, Básicas), folders, search, filters and sort links stay above the table, which stacks into cards below 1100 px. No "Conta" select (a note stands in). The status chips still say NO AR, DESLIGADA and RASCUNHO, with no icon. Recent comments keep FewChat's wording, and the account note does not name the handle. A post's picture shows only from Instagram's 25 newest posts or a hub image upload (videos uploaded here show a placeholder).
  - The automation editor has no artboard. On phones its canvas opens small. By keyboard a step opens and a trigger can be added, but moving and connecting steps needs a pointer.
- Removing the app erases the tokens of the accounts that person connected only for accounts connected (or reconnected) after `hub_6_meta_user.sql`. Which id Meta names in an Instagram Login removal callback is not verified.
