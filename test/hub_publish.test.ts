import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeD1 } from "./d1shim";
import { saveAccount, saveWorkspace } from "../src/hub/accounts";
import { importKey } from "../src/hub/crypto";
import type { HubEnv, MediaInfo, NetworkAdapter, PublishJob, PublishResult } from "../src/hub/types";
import { setSetting } from "../src/db";

vi.mock("../src/hub/media", () => ({
  mediaInfo: vi.fn(async (_db: D1Database, keys: string[]) => keys.filter((k) => !k.startsWith("missing")).map((key) => ({ key, mime: "image/jpeg", bytes: 1000 }))),
  signedUrl: vi.fn(async (_env: HubEnv, origin: string, info: MediaInfo, now: number) => ({ ...info, url: `${origin}/m/${info.key}`, expiresAt: now + 1 })),
}));
vi.mock("../src/hub/validate", () => ({ validate: vi.fn((_n: string, v: { caption: string }) => (v.caption.includes("ruim") ? ["Legenda inválida."] : [])) }));
vi.mock("../src/hub/engine", () => ({ bindAutomation: vi.fn(async () => {}) }));
vi.mock("../src/hub/net", () => {
  const make = (network: string) => ({ network, publish: vi.fn(), status: vi.fn() });
  return { adapters: { instagram: make("instagram"), facebook: make("facebook"), linkedin: make("linkedin") } };
});

import { adapters } from "../src/hub/net";
import { bindAutomation } from "../src/hub/engine";
import { cancelPost, DISCONNECTED, getPost, listPosts, publishTick, retryVariant, runPublishJobs, savePost } from "../src/hub/publish";

const SECRET = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
const NOW = Date.UTC(2026, 11, 8, 15);
const MIN = 60_000;
const ORIGIN = "https://ecoa.example";
const ALREADY = "Este post já foi publicado no Instagram, mas o Ecoa não guardou o link. Confira no perfil antes de publicar de novo.";

const pub = (n: "instagram" | "facebook" | "linkedin") => vi.mocked(adapters[n]!.publish as NetworkAdapter["publish"]);
const stat = (n: "instagram" | "facebook" | "linkedin") => vi.mocked(adapters[n]!.status as NetworkAdapter["status"]);

let env: HubEnv;
let sent: { body: PublishJob; delaySeconds?: number }[];
const pushes: string[] = [];

beforeEach(() => {
  sent = [];
  const queue = {
    sendBatch: vi.fn(async (msgs: { body: PublishJob }[]) => void sent.push(...msgs)),
    send: vi.fn(async (body: PublishJob, o?: { delaySeconds?: number }) => void sent.push({ body, delaySeconds: o?.delaySeconds })),
  };
  env = { DB: makeD1(), HUB_TOKEN_KEY: SECRET, PUBLISH_QUEUE: queue, ALERT_TOPIC: "topic" } as unknown as HubEnv;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_u: string, init?: RequestInit) => {
      pushes.push(`${(init?.headers as Record<string, string>).Title} | ${init?.body}`);
      return new Response("ok");
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  pushes.length = 0;
});

async function account(network: "instagram" | "facebook" | "linkedin", name: string, opts: { ws?: string; expiresAt?: number | null; dm?: boolean } = {}) {
  const id = await saveAccount(
    env.DB,
    opts.ws ?? "default",
    { network, externalId: name, name, avatarUrl: null, scopes: [], tokenExpiresAt: opts.expiresAt ?? null },
    { access: `tok-${name}`, expiresAt: opts.expiresAt ?? null },
    await importKey(SECRET),
    1,
  );
  if (opts.dm) {
    await env.DB.prepare("UPDATE hub_accounts SET dm_engine = 1, token_sealed = NULL WHERE id = ?").bind(id).run();
    await setSetting(env.DB, "ig_token", "IGtok");
  }
  return id;
}
const variants = (postId: string) =>
  env.DB.prepare("SELECT * FROM hub_variants WHERE post_id = ? ORDER BY account_id").bind(postId).all<Record<string, unknown>>().then((r) => r.results);
const variantOf = (id: string) => env.DB.prepare("SELECT * FROM hub_variants WHERE id = ?").bind(id).first<Record<string, any>>();
const postStatus = (id: string) => env.DB.prepare("SELECT status FROM hub_posts WHERE id = ?").bind(id).first<{ status: string }>().then((r) => r?.status);
const count = (t: string) => env.DB.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first<{ n: number }>().then((r) => r!.n);

async function schedule(accountIds: string[], at = NOW - MIN, triggerIds?: number[]) {
  const r = await savePost(env, { workspaceId: "default", scheduledAt: at, variants: accountIds.map((accountId) => ({ accountId, caption: "oi", mediaKeys: ["k1"], options: {}, triggerIds })) }, NOW - 10 * MIN);
  if (!("id" in r)) throw new Error(JSON.stringify(r));
  return r.id;
}
// Schedules, ticks, and hands back the queued jobs.
async function queued(accountIds: string[], triggerIds?: number[]) {
  const id = await schedule(accountIds, NOW - MIN, triggerIds);
  await publishTick(env, ORIGIN, NOW);
  return { id, jobs: sent.map((s) => s.body) };
}

describe("savePost", () => {
  it("validates every variant and writes nothing when one fails", async () => {
    const ig = await account("instagram", "loja");
    const fb = await account("facebook", "pagina");
    const r = await savePost(
      env,
      {
        workspaceId: "default",
        scheduledAt: null,
        variants: [
          { accountId: ig, caption: "ok", mediaKeys: ["k1"], options: {} },
          { accountId: fb, caption: "ruim", mediaKeys: ["missing-1"], options: {} },
        ],
      },
      NOW,
    );
    expect(r).toEqual({ errors: { [fb]: ["Uma das mídias ainda não terminou de enviar ou não foi encontrada.", "Legenda inválida."] } });
    expect(await count("hub_posts")).toBe(0);
    expect(await count("hub_variants")).toBe(0);
  });

  it("refuses accounts from another workspace, disconnected ones and unknown ids", async () => {
    await saveWorkspace(env.DB, { id: "outra", name: "Outra", color: "#112233" }, 1);
    const other = await account("linkedin", "eu", { ws: "outra" });
    const off = await account("facebook", "pagina");
    await env.DB.prepare("UPDATE hub_accounts SET status = 'reconnect' WHERE id = ?").bind(off).run();
    const r = await savePost(
      env,
      { workspaceId: "default", scheduledAt: null, variants: [other, off, "nope"].map((accountId) => ({ accountId, caption: "x", mediaKeys: [], options: {} })) },
      NOW,
    );
    expect(r).toEqual({ errors: { [other]: ["Conta não encontrada neste espaço de trabalho."], [off]: [DISCONNECTED], nope: ["Conta não encontrada neste espaço de trabalho."] } });
    expect(await count("hub_posts")).toBe(0);
  });

  it("saves drafts and scheduled posts, automations only on Instagram variants, and replaces until publishing starts", async () => {
    const ig = await account("instagram", "loja");
    const fb = await account("facebook", "pagina");
    const draft = await savePost(env, { workspaceId: "default", scheduledAt: null, draft: true, variants: [{ accountId: ig, caption: "a", mediaKeys: [], options: {}, triggerIds: [4, 4] }, { accountId: fb, caption: "b", mediaKeys: [], options: {}, triggerIds: [5] }] }, NOW);
    const id = (draft as { id: string }).id;
    expect(await getPost(env.DB, id)).toMatchObject({ status: "draft", scheduledAt: null, createdAt: NOW });
    expect((await env.DB.prepare("SELECT trigger_id FROM hub_post_automations").all()).results).toEqual([{ trigger_id: 4 }]);

    expect(await savePost(env, { workspaceId: "default", scheduledAt: null, variants: [{ accountId: fb, caption: "c", mediaKeys: [], options: {} }] }, NOW + 1, id)).toEqual({ id });
    const p = (await getPost(env.DB, id))!;
    expect(p).toMatchObject({ status: "scheduled", scheduledAt: NOW + 1 });
    expect(p.variants.map((v) => [v.caption, v.status])).toEqual([["c", "scheduled"]]);
    expect(await count("hub_post_automations")).toBe(0);

    await env.DB.prepare("UPDATE hub_variants SET status = 'publishing'").run();
    expect(await savePost(env, { workspaceId: "default", scheduledAt: null, variants: [{ accountId: fb, caption: "d", mediaKeys: [], options: {} }] }, NOW, id)).toHaveProperty("errors.post");
  });

  it("an edit that loses the race with the scheduler writes nothing", async () => {
    const ig = await account("instagram", "loja");
    const id = await schedule([ig], NOW + MIN, [7]);
    // The tick claimed the post but not its variants yet: the pre-checks pass, the batch must not.
    await env.DB.prepare("UPDATE hub_posts SET status = 'publishing' WHERE id = ?").bind(id).run();
    const before = await variants(id);
    const r = await savePost(env, { workspaceId: "default", scheduledAt: null, variants: [{ accountId: ig, caption: "novo", mediaKeys: [], options: {}, triggerIds: [8] }] }, NOW, id);
    expect(r).toEqual({ errors: { post: ["Este post começou a ser publicado enquanto você editava e não foi alterado."] } });
    expect(await variants(id)).toEqual(before);
    expect((await env.DB.prepare("SELECT trigger_id FROM hub_post_automations").all()).results).toEqual([{ trigger_id: 7 }]);
    expect(await postStatus(id)).toBe("publishing");
  });
});

describe("publishTick", () => {
  it("queues a due post exactly once across overlapping ticks and leaves future posts alone", async () => {
    const ig = await account("instagram", "loja");
    const fb = await account("facebook", "pagina");
    const due = await schedule([ig, fb]);
    const later = await schedule([ig], NOW + 5 * MIN);
    await Promise.all([publishTick(env, ORIGIN, NOW), publishTick(env, ORIGIN, NOW)]);
    await publishTick(env, ORIGIN, NOW + 1000);
    expect(sent).toHaveLength(2);
    const vs = await variants(due);
    expect(new Set(sent.map((s) => s.body.variantId))).toEqual(new Set(vs.map((v) => v.id)));
    for (const v of vs) expect(v).toMatchObject({ status: "queued" });
    expect(sent.map((s) => s.body.publishKey).sort()).toEqual(vs.map((v) => v.publish_key).sort());
    expect(await postStatus(due)).toBe("publishing");
    expect(await postStatus(later)).toBe("scheduled");
  });

  it("re-sends a queued job that never arrived, with the same key", async () => {
    const fb = await account("facebook", "pagina");
    const { jobs } = await queued([fb]);
    sent = [];
    await publishTick(env, ORIGIN, NOW + 16 * MIN);
    expect(sent.map((s) => s.body)).toEqual(jobs);
  });

  it("rolls post status up: published, failed and partial", async () => {
    const a = await account("facebook", "a");
    const b = await account("linkedin", "b");
    const ids = [await schedule([a, b]), await schedule([a, b]), await schedule([a, b])];
    await publishTick(env, ORIGIN, NOW);
    const outcome = [
      ["published", "published"],
      ["failed", "failed"],
      ["published", "failed"],
    ];
    for (const [i, id] of ids.entries()) {
      const vs = await variants(id);
      for (const [j, v] of vs.entries()) await env.DB.prepare("UPDATE hub_variants SET status = ? WHERE id = ?").bind(outcome[i][j], v.id).run();
    }
    const inFlight = await schedule([a, b]);
    await publishTick(env, ORIGIN, NOW + 1000);
    expect(await Promise.all(ids.map(postStatus))).toEqual(["published", "failed", "partial"]);
    expect(await postStatus(inFlight)).toBe("publishing");
  });
});

describe("runPublishJobs", () => {
  it("publishes once: a duplicate delivery is ignored", async () => {
    const fb = await account("facebook", "pagina");
    const { id, jobs } = await queued([fb]);
    pub("facebook").mockResolvedValue({ ok: true, externalId: "fb_1", url: "https://fb/1" });
    await runPublishJobs(env, ORIGIN, [...jobs, ...jobs], NOW);
    await runPublishJobs(env, ORIGIN, jobs, NOW);
    expect(pub("facebook")).toHaveBeenCalledTimes(1);
    const [, , media, tokens] = pub("facebook").mock.calls[0];
    expect(media[0].url).toBe(`${ORIGIN}/m/k1`);
    expect(tokens.access).toBe("tok-pagina");
    expect((await variants(id))[0]).toMatchObject({ status: "published", external_id: "fb_1", url: "https://fb/1", published_at: NOW });
    await publishTick(env, ORIGIN, NOW + 1000);
    expect(await postStatus(id)).toBe("published");
  });

  it("pending saves remote_ref; the tick polls status(), and a retry with remote_ref never publishes again", async () => {
    const ig = await account("instagram", "loja");
    const { id, jobs } = await queued([ig]);
    pub("instagram").mockResolvedValue({ ok: "pending", remoteRef: "container-1" });
    await runPublishJobs(env, ORIGIN, jobs, NOW);
    const v = (await variants(id))[0];
    expect(v).toMatchObject({ status: "publishing", remote_ref: "container-1", next_check_at: NOW + 30_000 });

    stat("instagram").mockResolvedValue({ ok: "pending", remoteRef: "container-1" });
    await publishTick(env, ORIGIN, NOW + 10_000); // not due yet
    expect(stat("instagram")).not.toHaveBeenCalled();
    await publishTick(env, ORIGIN, NOW + 30_000);
    expect(stat("instagram")).toHaveBeenCalledWith(expect.anything(), "container-1", expect.anything());
    expect(await variantOf(v.id as string)).toMatchObject({ next_check_at: NOW + 90_000, updated_at: NOW });

    // A queue redelivery of a variant that already has a remote_ref (forced back to queued) only asks status().
    await env.DB.prepare("UPDATE hub_variants SET status = 'queued' WHERE id = ?").bind(v.id).run();
    stat("instagram").mockResolvedValue({ ok: true, externalId: "media_9" });
    await runPublishJobs(env, ORIGIN, jobs, NOW + MIN);
    expect(pub("instagram")).toHaveBeenCalledTimes(1);
    expect(await variantOf(v.id as string)).toMatchObject({ status: "published", external_id: "media_9" });
  });

  it("gives up on a pending variant after 15 minutes", async () => {
    const ig = await account("instagram", "loja");
    const { id, jobs } = await queued([ig]);
    pub("instagram").mockResolvedValue({ ok: "pending", remoteRef: "c" });
    stat("instagram").mockResolvedValue({ ok: "pending", remoteRef: "c" });
    await runPublishJobs(env, ORIGIN, jobs, NOW);
    await publishTick(env, ORIGIN, NOW + 14 * MIN);
    expect((await variants(id))[0]).toMatchObject({ status: "publishing" });
    await publishTick(env, ORIGIN, NOW + 16 * MIN);
    expect((await variants(id))[0]).toMatchObject({ status: "failed", remote_ref: "c" });
    expect(String((await variants(id))[0].error)).toMatch(/15 minutos/);
    expect(await postStatus(id)).toBe("failed");
    expect(pushes).toEqual([expect.stringMatching(/^Ecoa: falha ao publicar \| .*Instagram, loja/)]);

    // "Tentar de novo" with a remote_ref only asks status(); Instagram's "already published" settles it as published.
    stat("instagram").mockResolvedValue({ ok: false, retryable: false, error: ALREADY });
    sent = [];
    await retryVariant(env, (await variants(id))[0].id as string, NOW + 20 * MIN);
    await runPublishJobs(env, ORIGIN, [sent[0].body], NOW + 20 * MIN);
    expect(pub("instagram")).toHaveBeenCalledTimes(1);
    expect((await variants(id))[0]).toMatchObject({ status: "published", remote_ref: "c", error: null, external_id: null, url: null, published_at: NOW + 20 * MIN });
    expect(vi.mocked(bindAutomation)).not.toHaveBeenCalled();
  });

  it("the tick's poll keeps the remote_ref when Instagram says the post already went out", async () => {
    const ig = await account("instagram", "loja");
    const { id, jobs } = await queued([ig]);
    pub("instagram").mockResolvedValue({ ok: "pending", remoteRef: "c" });
    await runPublishJobs(env, ORIGIN, jobs, NOW);
    stat("instagram").mockResolvedValue({ ok: false, retryable: false, error: ALREADY });
    await publishTick(env, ORIGIN, NOW + MIN);
    expect((await variants(id))[0]).toMatchObject({ status: "published", remote_ref: "c", error: null });
    expect(await postStatus(id)).toBe("published");
    expect(pushes).toEqual([]);
  });

  it("a poll leases the row first, so an overlapping tick never calls status() for it again", async () => {
    const li = await account("linkedin", "eu");
    const { id, jobs } = await queued([li]);
    pub("linkedin").mockResolvedValue({ ok: "pending", remoteRef: "v|x" });
    await runPublishJobs(env, ORIGIN, jobs, NOW);
    stat("linkedin").mockImplementation(async () => {
      await publishTick(env, ORIGIN, NOW + MIN); // a second cron run while the first is still inside status()
      return { ok: true, externalId: "urn:li:share:1" };
    });
    await publishTick(env, ORIGIN, NOW + MIN);
    expect(stat("linkedin")).toHaveBeenCalledTimes(1);
    expect((await variants(id))[0]).toMatchObject({ status: "published", external_id: "urn:li:share:1" });
  });

  it("a status() whose outcome was lost is never asked again for a LinkedIn video", async () => {
    const li = await account("linkedin", "eu");
    const { id, jobs } = await queued([li]);
    pub("linkedin").mockResolvedValue({ ok: "pending", remoteRef: "v|x" });
    await runPublishJobs(env, ORIGIN, jobs, NOW);
    stat("linkedin").mockRejectedValue(new Error("D1 down after the post went out"));
    await publishTick(env, ORIGIN, NOW + MIN);
    await publishTick(env, ORIGIN, NOW + 3 * MIN);
    expect(stat("linkedin")).toHaveBeenCalledTimes(1);
    expect((await variants(id))[0]).toMatchObject({ status: "failed", remote_ref: null, error: expect.stringMatching(/Confira na rede/) });
  });

  it("an expired token fails the variant once, sets the account to reconnect and never retries", async () => {
    const li = await account("linkedin", "eu", { expiresAt: NOW + 5 * MIN });
    const { id, jobs } = await queued([li]);
    await runPublishJobs(env, ORIGIN, jobs, NOW + 10 * MIN);
    expect(pub("linkedin")).not.toHaveBeenCalled();
    expect((await variants(id))[0]).toMatchObject({ status: "failed", error: DISCONNECTED });
    expect((await env.DB.prepare("SELECT status FROM hub_accounts WHERE id = ?").bind(li).first())!.status).toBe("reconnect");
    expect(sent).toHaveLength(1); // only the original job
    expect(pushes.join()).not.toContain("tok-");
  });

  it("an auth error from the network also asks for a reconnect", async () => {
    const fb = await account("facebook", "pagina");
    const { id, jobs } = await queued([fb]);
    pub("facebook").mockResolvedValue({ ok: false, retryable: false, error: "facebook 400 code 190: OAuthException" });
    await runPublishJobs(env, ORIGIN, jobs, NOW);
    expect((await variants(id))[0]).toMatchObject({ status: "failed", error: DISCONNECTED });
    expect((await env.DB.prepare("SELECT status FROM hub_accounts WHERE id = ?").bind(fb).first())!.status).toBe("reconnect");
  });

  it("a retryable error requeues with a growing delay, then fails after 3 attempts", async () => {
    const fb = await account("facebook", "pagina");
    const { id, jobs } = await queued([fb]);
    pub("facebook").mockResolvedValue({ ok: false, retryable: true, error: "Facebook fora do ar" } satisfies PublishResult);
    await runPublishJobs(env, ORIGIN, jobs, NOW);
    await runPublishJobs(env, ORIGIN, [sent[1].body], NOW + MIN);
    await runPublishJobs(env, ORIGIN, [sent[2].body], NOW + 3 * MIN);
    expect(pub("facebook")).toHaveBeenCalledTimes(3);
    expect(sent.slice(1).map((s) => [s.body.attempt, s.delaySeconds])).toEqual([
      [1, 60],
      [2, 120],
    ]);
    expect((await variants(id))[0]).toMatchObject({ status: "failed", attempts: 2, error: "Facebook fora do ar" });
    expect(pushes).toHaveLength(1);
  });

  it("one job throwing never stops the others", async () => {
    const a = await account("facebook", "a");
    const b = await account("linkedin", "b");
    const { jobs } = await queued([a, b]);
    pub("facebook").mockRejectedValue(new Error("boom"));
    pub("linkedin").mockResolvedValue({ ok: true, externalId: "urn:li:share:1" });
    await expect(runPublishJobs(env, ORIGIN, jobs, NOW)).resolves.toBeUndefined();
    const byAcc = Object.fromEntries((await env.DB.prepare("SELECT account_id, status, error FROM hub_variants").all<Record<string, string>>()).results.map((r) => [r.account_id, r]));
    expect(byAcc[a]).toMatchObject({ status: "failed", error: expect.stringMatching(/Confira na rede/) });
    expect(byAcc[b]).toMatchObject({ status: "published" });
  });

  it("binds automations once, only for the DM account's Instagram variant", async () => {
    const dm = await account("instagram", "dm", { dm: true });
    const other = await account("instagram", "outra");
    const { jobs } = await queued([dm, other], [11, 12]);
    pub("instagram").mockImplementation(async (_e, v) => ({ ok: true, externalId: `media-${v.accountId}` }));
    await runPublishJobs(env, ORIGIN, jobs, NOW);
    await runPublishJobs(env, ORIGIN, jobs, NOW);
    expect(pub("instagram").mock.calls.map((c) => c[3].access).sort()).toEqual(["IGtok", "tok-outra"]);
    expect(vi.mocked(bindAutomation).mock.calls).toEqual([
      [env.DB, 11, `media-${dm}`],
      [env.DB, 12, `media-${dm}`],
    ]);
  });
});

describe("cancel and retry", () => {
  it("cancels a scheduled post and retries a failed variant through the queue", async () => {
    const fb = await account("facebook", "pagina");
    const id = await schedule([fb], NOW + 10 * MIN);
    await cancelPost(env, id, NOW);
    expect(await postStatus(id)).toBe("draft");
    expect((await variants(id))[0]).toMatchObject({ status: "draft" });

    const { id: id2, jobs } = await queued([fb]);
    pub("facebook").mockResolvedValueOnce({ ok: false, retryable: false, error: "Recusado" });
    await runPublishJobs(env, ORIGIN, jobs, NOW);
    await publishTick(env, ORIGIN, NOW + 1000);
    expect(await postStatus(id2)).toBe("failed");
    sent = [];
    await retryVariant(env, jobs[0].variantId, NOW + MIN);
    expect(await postStatus(id2)).toBe("publishing");
    expect(sent).toHaveLength(1);
    pub("facebook").mockResolvedValueOnce({ ok: true, externalId: "x" });
    await runPublishJobs(env, ORIGIN, [sent[0].body], NOW + MIN);
    await publishTick(env, ORIGIN, NOW + 2 * MIN);
    expect(await postStatus(id2)).toBe("published");
    await retryVariant(env, jobs[0].variantId, NOW + 3 * MIN); // published: untouched
    expect(sent).toHaveLength(1);
  });
});

describe("listPosts", () => {
  it("orders by scheduled time (creation time for drafts), filters by range and workspace", async () => {
    await saveWorkspace(env.DB, { id: "outra", name: "Outra", color: "#112233" }, 1);
    const fb = await account("facebook", "pagina");
    const li = await account("linkedin", "eu", { ws: "outra" });
    const save = (accountId: string, ws: string, at: number | null, draft = false) =>
      savePost(env, { workspaceId: ws, scheduledAt: at, draft, variants: [{ accountId, caption: "x", mediaKeys: [], options: {} }] }, NOW).then((r) => (r as { id: string }).id);
    const late = await save(fb, "default", NOW + 3 * MIN);
    const early = await save(fb, "default", NOW + MIN);
    const draft = await save(fb, "default", null, true); // listed at its creation time, NOW
    const otherWs = await save(li, "outra", NOW + 2 * MIN);
    await save(fb, "default", NOW + 60 * MIN); // out of range

    expect((await listPosts(env.DB, NOW, NOW + 10 * MIN)).map((p) => p.id)).toEqual([draft, early, otherWs, late]);
    const mine = await listPosts(env.DB, NOW, NOW + 10 * MIN, "default");
    expect(mine.map((p) => p.id)).toEqual([draft, early, late]);
    expect(mine[1].variants).toEqual([expect.objectContaining({ accountId: fb, network: "facebook", accountName: "pagina", caption: "x", status: "scheduled", mediaKeys: [] })]);
  });
});
