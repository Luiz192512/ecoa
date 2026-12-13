// The publish pipeline (task 3.1): scheduling, the publish queue's consumer, polling pending variants, alerts.
//
// Never posting twice:
// - Every state change is a conditional UPDATE on the current status, so overlapping cron runs and duplicate queue
//   deliveries each find nothing left to claim.
// - A variant goes to 'publishing' before the network call. A variant left in 'publishing' without remote_ref (a crash
//   or a D1 error right after a sync publish) is never published again automatically: after STUCK_MS it fails with a
//   message asking the owner to check the network first.
// - Async flows (Instagram containers) save remote_ref as soon as publish() answers 'pending'; from then on only
//   status() is called, by the cron and by any retry.
// Residual risk (sync flows: Facebook text/photo, LinkedIn text/image): the network accepted the post and the UPDATE
// right after the call failed. The variant then fails with "confira na rede", it is not retried on its own.
import { alert, logError } from "../health";
import { getAccount, loadTokens, setStatus } from "./accounts";
import { bindPublished } from "./bind";
import { importKey } from "./crypto";
import { mediaInfo, signedUrl } from "./media";
import { adapters } from "./net";
import { isAlreadyPublished } from "./net/instagram";
import type { HubEnv, Network, NetworkAdapter, PostStatus, PostVariant, PublishJob, PublishResult, SocialAccount, TokenSet, VariantStatus } from "./types";
import { validate } from "./validate";

const MIN = 60_000;
const POSTS_PER_TICK = 10;
const VARIANTS_PER_TICK = 25;
const MAX_ATTEMPTS = 3;
const FIRST_CHECK_MS = 30_000;
const CHECK_EVERY_MS = 60_000;
const PENDING_GIVE_UP_MS = 15 * MIN;
const QUEUED_STALE_MS = 15 * MIN; // longer than the longest retry delay (2 min)
const STUCK_MS = 20 * MIN; // longer than a queue consumer can run
// Every statement of a post edit (and of a new post, harmlessly) runs only while the post is editable. Binds the post id.
const EDITABLE = "EXISTS (SELECT 1 FROM hub_posts WHERE id = ? AND status IN ('draft', 'scheduled'))";
const POLL_LEASE_MS = 5 * MIN; // longer than one status() call; settle() sets the real next check

export const DISCONNECTED = "Conta desconectada: reconecte em Contas";
const CHECK_NETWORK = "Não foi possível confirmar se o post saiu. Confira na rede antes de tentar de novo.";
const PENDING_TIMEOUT = "A rede não terminou de processar o post em 15 minutos. Confira na rede e tente de novo.";
// shortcut: PublishResult carries no "auth" flag, so an auth failure is told by its wording; add a flag to the contract if this misfires.
const AUTH_ERROR = /reconect|OAuthException|code 190|\b401\b|invalid.?token|token.{0,20}(expired|invalid)/i;

interface VariantRow {
  id: string;
  post_id: string;
  account_id: string;
  caption: string;
  media_keys: string;
  options: string;
  status: VariantStatus;
  remote_ref: string | null;
  external_id: string | null;
  url: string | null;
  error: string | null;
  attempts: number;
  publish_key: string | null;
  next_check_at: number | null;
  published_at: number | null;
  updated_at: number;
}

const job = (variantId: string, publishKey: string, attempt: number): PublishJob => ({ kind: "publish", variantId, publishKey, attempt });

async function sendJobs(env: HubEnv, jobs: PublishJob[]): Promise<void> {
  if (!env.PUBLISH_QUEUE) throw new Error("PUBLISH_QUEUE is not bound");
  for (let i = 0; i < jobs.length; i += 100) await env.PUBLISH_QUEUE.sendBatch(jobs.slice(i, i + 100).map((body) => ({ body })));
}

// Every minute: queues the variants of posts that are due (scheduled_at <= now), and polls pending ones.
export async function publishTick(env: HubEnv, origin: string, now: number): Promise<void> {
  const db = env.DB;
  if (env.PUBLISH_QUEUE) {
    // (a) Claim due posts, then their variants. Each UPDATE is one atomic statement guarded by the old status, so two
    // overlapping ticks never claim the same row; the variant step also picks up a tick that died between the two.
    await db
      .prepare(
        `UPDATE hub_posts SET status = 'publishing', updated_at = ?1 WHERE status = 'scheduled' AND id IN
           (SELECT id FROM hub_posts WHERE status = 'scheduled' AND scheduled_at <= ?1 ORDER BY scheduled_at LIMIT ${POSTS_PER_TICK})`,
      )
      .bind(now)
      .run();
    const { results: claimed } = await db
      .prepare(
        `UPDATE hub_variants SET status = 'queued', publish_key = ?2 || ':' || id, attempts = 0, error = NULL, updated_at = ?1
         WHERE status = 'scheduled' AND id IN (SELECT v.id FROM hub_variants v JOIN hub_posts p ON p.id = v.post_id
           WHERE v.status = 'scheduled' AND p.status = 'publishing' LIMIT ${VARIANTS_PER_TICK})
         RETURNING id, publish_key, attempts`,
      )
      .bind(now, crypto.randomUUID())
      .all<{ id: string; publish_key: string; attempts: number }>();
    // A queued job lost on the way (sendBatch failed, a delayed retry that never came): sent again with the same key,
    // so if the first one does arrive only one of them claims the variant.
    const { results: stale } = await db
      .prepare(`UPDATE hub_variants SET updated_at = ?1 WHERE id IN (SELECT id FROM hub_variants WHERE status = 'queued' AND updated_at < ?2 LIMIT ${VARIANTS_PER_TICK}) RETURNING id, publish_key, attempts`)
      .bind(now, now - QUEUED_STALE_MS)
      .all<{ id: string; publish_key: string; attempts: number }>();
    const jobs = [...claimed, ...stale].map((r) => job(r.id, r.publish_key, r.attempts));
    // A failed send leaves them 'queued': the stale sweep above sends them again later.
    if (jobs.length) await sendJobs(env, jobs).catch((e) => logError(db, "hub-publish", null, e, now));
  }

  // (b) Poll pending variants (remote_ref saved), oldest check first.
  const { results: due } = await db
    .prepare(`SELECT * FROM hub_variants WHERE status = 'publishing' AND remote_ref IS NOT NULL AND next_check_at <= ? ORDER BY next_check_at LIMIT ${VARIANTS_PER_TICK}`)
    .bind(now)
    .all<VariantRow>();
  for (const v of due) {
    try {
      // Lease: an overlapping tick that read the same row finds next_check_at moved and skips it, so status() (which
      // creates the LinkedIn video post) never runs twice at once for one variant.
      const lease = await db
        .prepare("UPDATE hub_variants SET next_check_at = ? WHERE id = ? AND status = 'publishing' AND next_check_at = ? RETURNING id")
        .bind(now + POLL_LEASE_MS, v.id, v.next_check_at)
        .first();
      if (!lease) continue;
      // updated_at is the first 'pending' answer: polls only move next_check_at.
      if (now - v.updated_at > PENDING_GIVE_UP_MS) {
        await fail(env, v, null, PENDING_TIMEOUT, now);
        continue;
      }
      const ready = await prepare(env, v, now);
      if (!ready) continue;
      await poll(env, v, ready, now);
    } catch (e) {
      await logError(db, "hub-publish", v.id, e, now);
      await db.prepare("UPDATE hub_variants SET next_check_at = ? WHERE id = ? AND status = 'publishing'").bind(now + CHECK_EVERY_MS, v.id).run();
    }
  }

  // Publishing with no remote_ref for too long: the consumer died around a sync publish. Never published again on its own.
  const { results: stuck } = await db
    .prepare(`SELECT * FROM hub_variants WHERE status = 'publishing' AND remote_ref IS NULL AND updated_at < ? LIMIT ${VARIANTS_PER_TICK}`)
    .bind(now - STUCK_MS)
    .all<VariantRow>();
  for (const v of stuck) await fail(env, v, null, CHECK_NETWORK, now);

  // (c) Roll post status up once nothing is in flight.
  await db
    .prepare(
      `UPDATE hub_posts SET updated_at = ?1, status = CASE
         WHEN NOT EXISTS (SELECT 1 FROM hub_variants v WHERE v.post_id = hub_posts.id AND v.status != 'published') THEN 'published'
         WHEN NOT EXISTS (SELECT 1 FROM hub_variants v WHERE v.post_id = hub_posts.id AND v.status != 'failed') THEN 'failed'
         ELSE 'partial' END
       WHERE status = 'publishing'
         AND NOT EXISTS (SELECT 1 FROM hub_variants v WHERE v.post_id = hub_posts.id AND v.status IN ('scheduled', 'queued', 'publishing'))`,
    )
    .bind(now)
    .run();
}

// The account, its tokens and its adapter, or the variant failed (and the account set to reconnect) when the token is
// gone or expired: a scheduled post on a disconnected account fails once, it never retries (Review Focus 1).
async function prepare(env: HubEnv, v: VariantRow, now: number) {
  const account = await getAccount(env.DB, v.account_id);
  if (!account) {
    await fail(env, v, null, "A conta deste post foi removida.", now);
    return null;
  }
  let tokens: TokenSet | null = null;
  if (account.status !== "reconnect") {
    try {
      tokens = await loadTokens(env.DB, account.id, env.HUB_TOKEN_KEY ? await importKey(env.HUB_TOKEN_KEY) : null);
    } catch {
      tokens = null; // never log what failed to open
    }
  }
  if (!tokens || (tokens.expiresAt !== null && tokens.expiresAt <= now)) {
    if (account.status !== "reconnect") await setStatus(env.DB, account.id, "reconnect", now);
    await fail(env, v, account, DISCONNECTED, now);
    return null;
  }
  const adapter = adapters[account.network];
  if (!adapter) {
    await fail(env, v, account, "Rede não suportada.", now);
    return null;
  }
  return { account, tokens, adapter };
}

// Applies one publish() / status() answer to a variant in 'publishing'. fromStatus: the answer came from status().
// A LinkedIn video ref's status() is what creates the post: mark it first, so a lost write can never post it twice.
const POSTING = "posting|";
async function poll(env: HubEnv, v: VariantRow, ready: { account: SocialAccount; adapter: NetworkAdapter; tokens: TokenSet }, now: number): Promise<void> {
  const ref = v.remote_ref!;
  if (ref.startsWith(POSTING)) return fail(env, v, ready.account, CHECK_NETWORK, now, true);
  if (ref.startsWith("v|")) await env.DB.prepare("UPDATE hub_variants SET remote_ref = ? WHERE id = ?").bind(POSTING + ref, v.id).run();
  await settle(env, v, ready.account, await ready.adapter.status(env, ref, ready.tokens), now, true);
}

async function settle(env: HubEnv, v: VariantRow, account: SocialAccount, r: PublishResult, now: number, fromStatus: boolean): Promise<void> {
  const db = env.DB;
  // status() answered without a post: take the poll() marker off.
  if (r.ok !== true) await db.prepare("UPDATE hub_variants SET remote_ref = substr(remote_ref, ?) WHERE id = ? AND remote_ref LIKE ?").bind(POSTING.length + 1, v.id, `${POSTING}%`).run();
  if (r.ok === true) {
    const res = await db
      .prepare(
        "UPDATE hub_variants SET status = 'published', external_id = ?, url = ?, published_at = ?, error = NULL, next_check_at = NULL, updated_at = ? WHERE id = ? AND status = 'publishing'",
      )
      .bind(r.externalId, r.url ?? null, now, now, v.id)
      .run();
    // Bound once: only the call that moved it to 'published'. A bind problem never fails the post.
    if (res.meta.changes && account.network === "instagram") await bindPublished(env, v.id, r.externalId, now).catch((e) => logError(db, "hub-bind", v.id, e, now));
    return;
  }
  if (r.ok === "pending") {
    // updated_at only moves when the remote_ref is new: it marks the start of the 15 minutes.
    await db
      .prepare(
        "UPDATE hub_variants SET remote_ref = ?1, next_check_at = ?2, updated_at = CASE WHEN remote_ref IS ?1 THEN updated_at ELSE ?3 END WHERE id = ?4 AND status = 'publishing'",
      )
      .bind(r.remoteRef, now + (fromStatus ? CHECK_EVERY_MS : FIRST_CHECK_MS), now, v.id)
      .run();
    return;
  }
  // Instagram published the container but its answer was lost: published, without the link it could not read back.
  // remote_ref stays, so nothing ever publishes it again.
  if (account.network === "instagram" && isAlreadyPublished(r.error)) {
    await db
      .prepare("UPDATE hub_variants SET status = 'published', published_at = ?, error = NULL, next_check_at = NULL, updated_at = ? WHERE id = ? AND status IN ('queued', 'publishing')")
      .bind(now, now, v.id)
      .run();
    return;
  }
  if (AUTH_ERROR.test(r.error)) {
    await setStatus(db, account.id, "reconnect", now);
    await fail(env, v, account, DISCONNECTED, now);
    return;
  }
  if (fromStatus) {
    // A status() blip: keep polling (the 15-minute limit still applies). A firm "no": the post never went out, so a
    // retry may start over with publish().
    if (r.retryable) await db.prepare("UPDATE hub_variants SET next_check_at = ? WHERE id = ? AND status = 'publishing'").bind(now + CHECK_EVERY_MS, v.id).run();
    else await fail(env, v, account, r.error, now, true);
    return;
  }
  const attempts = v.attempts + 1;
  if (!r.retryable || attempts >= MAX_ATTEMPTS) {
    await fail(env, v, account, r.error, now);
    return;
  }
  const res = await db
    .prepare("UPDATE hub_variants SET status = 'queued', attempts = ?, error = ?, updated_at = ? WHERE id = ? AND status = 'publishing'")
    .bind(attempts, r.error, now, v.id)
    .run();
  if (res.meta.changes) await env.PUBLISH_QUEUE!.send(job(v.id, v.publish_key!, attempts), { delaySeconds: 60 * 2 ** (attempts - 1) });
}

// Marks a variant failed (only from an in-flight status, never over a published one) and alerts the owner once.
async function fail(env: HubEnv, v: VariantRow, account: SocialAccount | null, error: string, now: number, clearRef = false): Promise<void> {
  const res = await env.DB.prepare(
    `UPDATE hub_variants SET status = 'failed', error = ?, next_check_at = NULL, updated_at = ?${clearRef ? ", remote_ref = NULL" : ""}
     WHERE id = ? AND status IN ('queued', 'publishing')`,
  )
    .bind(error.slice(0, 500), now, v.id)
    .run();
  if (!res.meta.changes) return;
  const a = account ?? (await getAccount(env.DB, v.account_id));
  const where = a ? `${NAMES[a.network]}, ${a.name}` : "conta removida";
  await alert(env, `hub-publish:${v.account_id}`, "falha ao publicar", `Um post não saiu em ${where}: ${error}`.slice(0, 600), now);
}

const NAMES: Record<Network, string> = { instagram: "Instagram", facebook: "Facebook", linkedin: "LinkedIn" };

const toVariant = (v: VariantRow): PostVariant => ({
  id: v.id,
  postId: v.post_id,
  accountId: v.account_id,
  caption: v.caption,
  mediaKeys: JSON.parse(v.media_keys || "[]"),
  options: JSON.parse(v.options || "{}"),
});

// The publish queue's consumer: one job per variant. Never posts twice (publish_key, remote_ref).
export async function runPublishJobs(env: HubEnv, origin: string, jobs: PublishJob[], now: number): Promise<void> {
  for (const j of jobs) {
    let v: VariantRow | null = null;
    let called = false;
    try {
      // Claim: only a 'queued' variant with this job's key; a duplicate delivery finds nothing.
      v = await env.DB.prepare("UPDATE hub_variants SET status = 'publishing', updated_at = ? WHERE id = ? AND publish_key = ? AND status = 'queued' RETURNING *")
        .bind(now, j.variantId, j.publishKey)
        .first<VariantRow>();
      if (!v) continue;
      const ready = await prepare(env, v, now);
      if (!ready) continue;
      if (v.remote_ref) {
        called = true;
        // The network already took this post once: ask how it went, never publish() again.
        await poll(env, v, ready, now);
        continue;
      }
      const pv = toVariant(v);
      const infos = await mediaInfo(env.DB, pv.mediaKeys);
      if (infos.length !== pv.mediaKeys.length) {
        await fail(env, v, ready.account, "Uma das mídias do post não foi encontrada.", now);
        continue;
      }
      const media = await Promise.all(infos.map((m) => signedUrl(env, origin, m, now)));
      called = true;
      const r = await ready.adapter.publish(env, pv, media, ready.tokens);
      await settle(env, v, ready.account, r, now, false);
    } catch (e) {
      await logError(env.DB, "hub-publish", j.variantId, e, now);
      // Before the network call nothing went out, so the plain error is enough; after it, the owner checks first.
      if (v) await fail(env, v, null, called ? CHECK_NETWORK : "Erro inesperado ao preparar o post. Tente de novo.", now).catch(() => {});
    }
  }
}

// What the composer sends. scheduledAt null = publish now. triggerIds: comment automations to bind once an Instagram
// variant is live (task 3.6). draft = save without scheduling.
export interface PostInput {
  workspaceId: string;
  scheduledAt: number | null;
  draft?: boolean;
  variants: { accountId: string; caption: string; mediaKeys: string[]; options: Record<string, unknown>; triggerIds?: number[] }[];
}

// One post as the calendar and the post page show it.
export interface PostView {
  id: string;
  workspaceId: string;
  status: PostStatus;
  scheduledAt: number | null;
  createdAt: number;
  variants: {
    id: string;
    accountId: string;
    network: Network;
    accountName: string;
    caption: string;
    mediaKeys: string[];
    options: Record<string, unknown>;
    status: VariantStatus;
    url: string | null;
    error: string | null;
    publishedAt: number | null;
  }[];
}

// Every account and validate.ts check a save runs, without writing anything (the composer's checklist asks this too).
// `networks` lines up with input.variants only when there are no errors.
export async function checkPost(db: D1Database, input: PostInput): Promise<{ errors: Record<string, string[]>; networks: Network[] }> {
  const errors: Record<string, string[]> = {};
  const networks: Network[] = [];
  for (const iv of input.variants) {
    const errs: string[] = (errors[iv.accountId] ??= []);
    const account = await getAccount(db, iv.accountId);
    if (!account || account.workspaceId !== input.workspaceId) {
      errs.push("Conta não encontrada neste espaço de trabalho.");
      continue;
    }
    networks.push(account.network);
    if (account.status !== "ok") errs.push(account.status === "reconnect" ? DISCONNECTED : "Esta conta está limitada pela rede no momento.");
    if (input.variants.filter((x) => x.accountId === iv.accountId).length > 1) errs.push("Esta conta aparece duas vezes no post.");
    const media = await mediaInfo(db, iv.mediaKeys);
    if (media.length !== iv.mediaKeys.length) errs.push("Uma das mídias ainda não terminou de enviar ou não foi encontrada.");
    const pv: PostVariant = { id: "", postId: "", accountId: iv.accountId, caption: iv.caption, mediaKeys: iv.mediaKeys, options: iv.options };
    errs.push(...validate(account.network, pv, media));
  }
  for (const k of Object.keys(errors)) {
    if (errors[k].length) errors[k] = [...new Set(errors[k])];
    else delete errors[k];
  }
  return { errors, networks };
}

// Creates (or, with postId, replaces a not-yet-published) post: validates every variant first (checkPost) and saves
// nothing if any fails. Scheduled in the past or "now" = due at the next tick.
export async function savePost(env: HubEnv, input: PostInput, now: number, postId?: string): Promise<{ id: string } | { errors: Record<string, string[]> }> {
  const db = env.DB;
  if (!input.variants.length) return { errors: { post: ["Escolha ao menos uma conta."] } };
  const { errors, networks } = await checkPost(db, input);
  if (Object.keys(errors).length) return { errors };

  const stmts: D1PreparedStatement[] = [];
  const id = postId ?? crypto.randomUUID();
  const status: PostStatus = input.draft ? "draft" : "scheduled";
  const scheduledAt = input.draft ? input.scheduledAt : (input.scheduledAt ?? now);
  if (postId) {
    const post = await db.prepare("SELECT workspace_id FROM hub_posts WHERE id = ?").bind(postId).first<{ workspace_id: string }>();
    if (!post || post.workspace_id !== input.workspaceId) return { errors: { post: ["Post não encontrado."] } };
    const live = await db.prepare("SELECT 1 FROM hub_variants WHERE post_id = ? AND status IN ('published', 'publishing') LIMIT 1").bind(postId).first();
    if (live) return { errors: { post: ["Este post já começou a ser publicado e não pode ser alterado."] } };
    stmts.push(
      db.prepare(`DELETE FROM hub_post_automations WHERE variant_id IN (SELECT id FROM hub_variants WHERE post_id = ?) AND ${EDITABLE}`).bind(postId, postId),
      db.prepare(`DELETE FROM hub_variants WHERE post_id = ? AND ${EDITABLE}`).bind(postId, postId),
      db.prepare("UPDATE hub_posts SET status = ?, scheduled_at = ?, updated_at = ? WHERE id = ? AND status IN ('draft', 'scheduled') RETURNING id").bind(status, scheduledAt, now, postId),
    );
  } else {
    stmts.push(
      db.prepare("INSERT INTO hub_posts (id, workspace_id, status, scheduled_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").bind(id, input.workspaceId, status, scheduledAt, now, now),
    );
  }
  input.variants.forEach((iv, i) => {
    const vid = crypto.randomUUID();
    stmts.push(
      db
        .prepare(`INSERT INTO hub_variants (id, post_id, account_id, caption, media_keys, options, status, updated_at) SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE ${EDITABLE}`)
        .bind(vid, id, iv.accountId, iv.caption, JSON.stringify(iv.mediaKeys), JSON.stringify(iv.options ?? {}), status, now, id),
    );
    if (networks[i] === "instagram") {
      for (const t of new Set(iv.triggerIds ?? [])) stmts.push(db.prepare(`INSERT INTO hub_post_automations (variant_id, trigger_id) SELECT ?, ? WHERE ${EDITABLE}`).bind(vid, t, id));
    }
  });
  const res = await db.batch(stmts);
  // The scheduler claimed the post between the checks above and the batch: nothing was written.
  if (postId && !(res[2] as D1Result).results?.length) return { errors: { post: ["Este post começou a ser publicado enquanto você editava e não foi alterado."] } };
  return { id };
}

// Cancels a scheduled post (back to draft); a published variant is never touched. Once publishing started it is too late.
export async function cancelPost(env: HubEnv, postId: string, now: number): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("UPDATE hub_variants SET status = 'draft', updated_at = ? WHERE post_id = ? AND status = 'scheduled' AND EXISTS (SELECT 1 FROM hub_posts WHERE id = ? AND status = 'scheduled')").bind(now, postId, postId),
    env.DB.prepare("UPDATE hub_posts SET status = 'draft', updated_at = ? WHERE id = ? AND status = 'scheduled'").bind(now, postId),
  ]);
}

// Moves a draft or scheduled post to another time (calendar drag and drop). False when it is no longer either: the
// scheduler claims a post with its own conditional UPDATE, so only one of the two wins.
export async function reschedulePost(env: HubEnv, postId: string, at: number, now: number): Promise<boolean> {
  const row = await env.DB.prepare("UPDATE hub_posts SET scheduled_at = ?, updated_at = ? WHERE id = ? AND status IN ('draft', 'scheduled') RETURNING id").bind(at, now, postId).first();
  return Boolean(row);
}

// Queues one failed variant again (owner pressed "Tentar de novo"), unless it is already published. A variant that
// timed out while pending keeps its remote_ref, so the retry asks status() instead of publishing a second time.
export async function retryVariant(env: HubEnv, variantId: string, now: number): Promise<void> {
  if (!env.PUBLISH_QUEUE) throw new Error("PUBLISH_QUEUE is not bound");
  const v = await env.DB.prepare(
    "UPDATE hub_variants SET status = 'queued', publish_key = ?, attempts = 0, error = NULL, next_check_at = NULL, updated_at = ? WHERE id = ? AND status = 'failed' RETURNING post_id, publish_key",
  )
    .bind(crypto.randomUUID(), now, variantId)
    .first<{ post_id: string; publish_key: string }>();
  if (!v) return;
  await env.DB.prepare("UPDATE hub_posts SET status = 'publishing', updated_at = ? WHERE id = ?").bind(now, v.post_id).run();
  await sendJobs(env, [job(variantId, v.publish_key, 0)]);
}

interface PostRow {
  id: string;
  workspace_id: string;
  status: PostStatus;
  scheduled_at: number | null;
  created_at: number;
}

async function views(db: D1Database, posts: PostRow[]): Promise<PostView[]> {
  const byPost = new Map<string, PostView["variants"]>(posts.map((p) => [p.id, []]));
  const ids = [...byPost.keys()];
  for (let i = 0; i < ids.length; i += 90) {
    const chunk = ids.slice(i, i + 90);
    const { results } = await db
      .prepare(
        `SELECT v.*, a.network, a.name AS account_name FROM hub_variants v JOIN hub_accounts a ON a.id = v.account_id
         WHERE v.post_id IN (${chunk.map(() => "?").join(",")}) ORDER BY a.network, a.name`,
      )
      .bind(...chunk)
      .all<VariantRow & { network: Network; account_name: string }>();
    for (const v of results) {
      byPost.get(v.post_id)!.push({
        id: v.id,
        accountId: v.account_id,
        network: v.network,
        accountName: v.account_name,
        caption: v.caption,
        mediaKeys: JSON.parse(v.media_keys || "[]"),
        options: JSON.parse(v.options || "{}"),
        status: v.status,
        url: v.url,
        error: v.error,
        publishedAt: v.published_at,
      });
    }
  }
  return posts.map((p) => ({ id: p.id, workspaceId: p.workspace_id, status: p.status, scheduledAt: p.scheduled_at, createdAt: p.created_at, variants: byPost.get(p.id)! }));
}

// Posts whose scheduled time (or creation time, for drafts) falls in [from, to), optionally for one workspace.
export async function listPosts(db: D1Database, from: number, to: number, workspaceId?: string): Promise<PostView[]> {
  const { results } = await db
    .prepare(
      `SELECT id, workspace_id, status, scheduled_at, created_at FROM hub_posts
       WHERE COALESCE(scheduled_at, created_at) >= ?1 AND COALESCE(scheduled_at, created_at) < ?2 AND (?3 IS NULL OR workspace_id = ?3)
       ORDER BY COALESCE(scheduled_at, created_at), created_at, id`,
    )
    .bind(from, to, workspaceId ?? null)
    .all<PostRow>();
  return views(db, results);
}

export async function getPost(db: D1Database, postId: string): Promise<PostView | null> {
  const p = await db.prepare("SELECT id, workspace_id, status, scheduled_at, created_at FROM hub_posts WHERE id = ?").bind(postId).first<PostRow>();
  return p ? (await views(db, [p]))[0] : null;
}
