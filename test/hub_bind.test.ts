import { afterEach, describe, expect, it, vi } from "vitest";
import { makeD1 } from "./d1shim";
import { bindPublished } from "../src/hub/bind";
import type { HubEnv } from "../src/hub/types";

const NOW = Date.UTC(2026, 11, 8, 15);

async function seed(dm: boolean, network = "instagram") {
  const env = { DB: makeD1(), ALERT_TOPIC: "topic" } as unknown as HubEnv;
  await env.DB.prepare("INSERT INTO hub_accounts (id, workspace_id, network, external_id, name, dm_engine, created_at, updated_at) VALUES ('a', 'default', ?, 'x', '@loja', ?, 1, 1)")
    .bind(network, dm ? 1 : 0)
    .run();
  await env.DB.prepare("INSERT INTO hub_posts (id, workspace_id, status, created_at, updated_at) VALUES ('p', 'default', 'publishing', 1, 1)").run();
  await env.DB.prepare("INSERT INTO hub_variants (id, post_id, account_id, status) VALUES ('v', 'p', 'a', 'published')").run();
  for (const [id, media] of [
    [1, "next"],
    [2, "already-bound"],
  ] as const) {
    await env.DB.prepare("INSERT INTO triggers (id, keyword, dm, source, media_id, enabled, created_at, updated_at) VALUES (?, 'quero', 'oi', 'comment', ?, 1, 1, 1)").bind(id, media).run();
    await env.DB.prepare("INSERT INTO hub_post_automations (variant_id, trigger_id) VALUES ('v', ?)").bind(id).run();
  }
  return env;
}
const media = (env: HubEnv) => env.DB.prepare("SELECT id, media_id FROM triggers ORDER BY id").all<{ id: number; media_id: string }>().then((r) => r.results.map((t) => t.media_id));

const pushes: string[] = [];
afterEach(() => {
  vi.unstubAllGlobals();
  pushes.length = 0;
});
const stubNtfy = () =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_u: string, init?: RequestInit) => {
      pushes.push(String((init?.headers as Record<string, string>).Title));
      return new Response("ok");
    }),
  );

describe("bindPublished", () => {
  it("binds the waiting automation on the DM account; one already bound elsewhere is logged and alerted, never thrown", async () => {
    stubNtfy();
    const env = await seed(true);
    await expect(bindPublished(env, "v", "media-1", NOW)).resolves.toBeUndefined();
    expect(await media(env)).toEqual(["media-1", "already-bound"]);
    expect((await env.DB.prepare("SELECT kind, ref FROM errors").all()).results).toEqual([{ kind: "hub-bind", ref: "v" }]);
    expect(pushes).toEqual(["Ecoa: automação não vinculada"]);
    expect((await env.DB.prepare("SELECT status FROM hub_variants").first())!.status).toBe("published");
  });

  it("ignores variants that are not on the DM account", async () => {
    for (const env of [await seed(false), await seed(true, "facebook")]) {
      await bindPublished(env, "v", "media-1", NOW);
      expect(await media(env)).toEqual(["next", "already-bound"]);
    }
  });
});
