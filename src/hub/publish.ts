// The publish pipeline (task 3.1): scheduling, the publish queue's consumer, polling pending variants, alerts.
import type { HubEnv, Network, PostStatus, PublishJob, VariantStatus } from "./types";

// Every minute: queues the variants of posts that are due (scheduled_at <= now), and polls pending ones.
export async function publishTick(env: HubEnv, origin: string, now: number): Promise<void> {
  throw new Error("publish: publishTick not implemented yet");
}

// The publish queue's consumer: one job per variant. Never posts twice (publish_key, remote_ref).
export async function runPublishJobs(env: HubEnv, origin: string, jobs: PublishJob[], now: number): Promise<void> {
  throw new Error("publish: runPublishJobs not implemented yet");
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

// Creates (or, with postId, replaces a not-yet-published) post: validates every variant first (validate.ts) and saves
// nothing if any fails. Scheduled in the past or "now" = due at the next tick.
export async function savePost(env: HubEnv, input: PostInput, now: number, postId?: string): Promise<{ id: string } | { errors: Record<string, string[]> }> {
  throw new Error("publish: savePost not implemented yet");
}

// Cancels a scheduled post (back to draft); a published variant is never touched.
export async function cancelPost(env: HubEnv, postId: string, now: number): Promise<void> {
  throw new Error("publish: cancelPost not implemented yet");
}

// Queues one failed variant again (owner pressed "Tentar de novo"), unless it is already published.
export async function retryVariant(env: HubEnv, variantId: string, now: number): Promise<void> {
  throw new Error("publish: retryVariant not implemented yet");
}

// Posts whose scheduled time (or creation time, for drafts) falls in [from, to), optionally for one workspace.
export async function listPosts(db: D1Database, from: number, to: number, workspaceId?: string): Promise<PostView[]> {
  throw new Error("publish: listPosts not implemented yet");
}

export async function getPost(db: D1Database, postId: string): Promise<PostView | null> {
  throw new Error("publish: getPost not implemented yet");
}
