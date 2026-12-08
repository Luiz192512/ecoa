import { afterEach, describe, expect, it, vi } from "vitest";
import { makeD1 } from "./d1shim";
import { saveAccount } from "../src/hub/accounts";
import { importKey } from "../src/hub/crypto";
import { runInsights, saveInsights } from "../src/hub/insights";
import { adapters } from "../src/hub/net";
import type { HubEnv, Network, NetworkAdapter } from "../src/hub/types";
import { getSetting, setSetting } from "../src/db";
import { useMetaState } from "../src/meta";

const SECRET = btoa(String.fromCharCode(...new Uint8Array(32).fill(9)));
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 8, 12);
const makeEnv = () => ({ DB: makeD1(), HUB_TOKEN_KEY: SECRET }) as unknown as HubEnv;

const originals = new Map<Network, NetworkAdapter["insights"]>();
function stub(network: Network, fn: NetworkAdapter["insights"]) {
  const a = adapters[network]!;
  if (!originals.has(network)) originals.set(network, a.insights);
  a.insights = vi.fn(fn);
  return a.insights as ReturnType<typeof vi.fn>;
}
afterEach(() => {
  for (const [n, fn] of originals) adapters[n]!.insights = fn;
  originals.clear();
});

async function add(env: HubEnv, network: Network, name: string) {
  return saveAccount(env.DB, "default", { network, externalId: name, name, avatarUrl: null, scopes: [], tokenExpiresAt: null }, { access: `tok-${name}`, expiresAt: null }, await importKey(SECRET), 1);
}
// Marks accounts as tried long ago, so they no longer count as never fetched.
const seen = (env: HubEnv, ids: string[]) => setSetting(env.DB, "hub_insights_tried", JSON.stringify(Object.fromEntries(ids.map((id) => [id, 1]))));
const accountRows = (env: HubEnv) => env.DB.prepare("SELECT * FROM hub_account_daily ORDER BY account_id, day").all<Record<string, unknown>>().then((r) => r.results);

describe("saveInsights", () => {
  it("upserts, and a metric a row lacks keeps the stored value", async () => {
    const env = makeEnv();
    await saveInsights(env.DB, [{ kind: "account", refId: "a", day: "2026-12-07", metrics: { followers: 100, reach: 50 } }], 1);
    await saveInsights(
      env.DB,
      [
        { kind: "account", refId: "a", day: "2026-12-07", metrics: { reach: 60, views: 9 } },
        { kind: "post", refId: "v", day: "2026-12-07", metrics: { likes: 3, saves: 1 } },
      ],
      2,
    );
    expect(await accountRows(env)).toEqual([{ account_id: "a", day: "2026-12-07", followers: 100, reach: 60, views: 9, engagements: null, clicks: null, updated_at: 2 }]);
    const post = await env.DB.prepare("SELECT likes, saves, views FROM hub_post_daily").first();
    expect(post).toEqual({ likes: 3, saves: 1, views: null });
  });

  it("writes more rows than one batch chunk", async () => {
    const env = makeEnv();
    const rows = Array.from({ length: 120 }, (_, i) => ({ kind: "account" as const, refId: "a", day: `d${String(i).padStart(3, "0")}`, metrics: { reach: i } }));
    await saveInsights(env.DB, rows, 1);
    expect(await accountRows(env)).toHaveLength(120);
  });
});

describe("runInsights", () => {
  it("respects the hourly gate", async () => {
    const env = makeEnv();
    await add(env, "instagram", "@loja");
    const spy = stub("instagram", async () => []);
    await runInsights(env, NOW);
    await runInsights(env, NOW + 59 * 60_000);
    expect(spy).toHaveBeenCalledTimes(1);
    await runInsights(env, NOW + HOUR);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(await getSetting(env.DB, "hub_insights_at")).toBe(String(NOW + HOUR));
  });

  it("looks back 28 days until the stored days reach that far, then 3 days every 6 hours and 2 days in between, and stores the rows", async () => {
    const env = makeEnv();
    const id = await add(env, "instagram", "@loja");
    const seen: number[] = [];
    const days = ["2026-12-08", "2026-11-01"];
    stub("instagram", async (_e, acc, tokens, since) => {
      expect(tokens.access).toBe("tok-@loja");
      seen.push(since);
      return [{ kind: "account", refId: acc.id, day: days.shift() ?? "2026-12-09", metrics: { reach: 1 } }];
    });
    await runInsights(env, NOW);
    await runInsights(env, NOW + 7 * HOUR);
    await runInsights(env, NOW + 14 * HOUR); // full run: 6 hours since the last one
    await runInsights(env, NOW + 15 * HOUR); // hourly light run
    expect(seen).toEqual([NOW - 28 * DAY, NOW + 7 * HOUR - 28 * DAY, NOW + 14 * HOUR - 3 * DAY, NOW + 15 * HOUR - 2 * DAY]);
    expect((await accountRows(env))[0]).toMatchObject({ account_id: id, day: "2026-11-01", reach: 1, updated_at: NOW + 7 * HOUR });
  });

  it("an auth: error sends the account to reconnect; skips reconnect and tokenless accounts", async () => {
    const env = makeEnv();
    const id = await add(env, "instagram", "@loja");
    const parked = await add(env, "instagram", "@parada");
    await env.DB.prepare("UPDATE hub_accounts SET status = 'reconnect' WHERE id = ?").bind(parked).run();
    await env.DB.prepare("INSERT INTO hub_accounts (id, workspace_id, network, external_id, name, status, dm_engine, created_at, updated_at) VALUES ('bare','default','instagram','x','x','ok',0,0,0)").run();
    const spy = stub("instagram", async () => {
      throw new Error("auth: instagram graph: HTTP 400 code 190");
    });
    await runInsights(env, NOW);
    expect(spy).toHaveBeenCalledTimes(1);
    const r = await env.DB.prepare("SELECT status FROM hub_accounts WHERE id = ?").bind(id).first<{ status: string }>();
    expect(r!.status).toBe("reconnect");
  });

  it("an adapter not implemented yet is skipped once per run, the others still run", async () => {
    const env = makeEnv();
    const ids = [await add(env, "facebook", "pagina1"), await add(env, "facebook", "pagina2"), await add(env, "instagram", "@loja")];
    await seen(env, ids);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fb = stub("facebook", async () => {
      throw new Error("facebook: insights not implemented yet");
    });
    const ig = stub("instagram", async () => []);
    const li = stub("linkedin", async () => []);
    await runInsights(env, NOW);
    expect(fb).toHaveBeenCalledTimes(1);
    expect(ig).toHaveBeenCalledTimes(1);
    expect(li).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("handles at most 5 accounts, least recently fetched first, and rotates accounts that return nothing", async () => {
    const env = makeEnv();
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) ids.push(await add(env, "linkedin", `perfil${i}`));
    // every account was fetched before (else 2 a run); the two with data are the freshest, ids[0] the freshest of all
    await seen(env, ids.slice(2));
    await saveInsights(env.DB, [{ kind: "account", refId: ids[0], day: "2026-12-01", metrics: { reach: 1 } }], NOW - HOUR);
    await saveInsights(env.DB, [{ kind: "account", refId: ids[1], day: "2026-12-01", metrics: { reach: 1 } }], NOW - 2 * HOUR);
    const order: string[] = [];
    stub("linkedin", async (_e, acc) => {
      order.push(acc.id);
      return [];
    });
    await runInsights(env, NOW);
    expect(order).toHaveLength(5);
    expect(order.slice(0, 5)).not.toContain(ids[0]);
    expect(order).not.toContain(ids[1]);
    order.length = 0;
    await runInsights(env, NOW + 6 * HOUR);
    // the 5 just tried go to the back: the 2 left over come first
    expect(order.slice(0, 2).sort()).toEqual([ids[1], ids[0]].sort());
    expect(order[0]).toBe(ids[1]);
  });

  it("while an account was never fetched, handles at most 2 accounts", async () => {
    const env = makeEnv();
    for (let i = 0; i < 4; i++) await add(env, "linkedin", `perfil${i}`);
    const li = stub("linkedin", async () => []);
    await runInsights(env, NOW);
    expect(li).toHaveBeenCalledTimes(2);
  });

  it("skips the DM account while Meta's read budget is busy, the others still run", async () => {
    const env = makeEnv();
    await add(env, "instagram", "@loja");
    await env.DB.prepare("INSERT INTO hub_accounts (id, workspace_id, network, external_id, name, status, dm_engine, created_at, updated_at) VALUES ('dm','default','instagram','dm','dm','ok',1,0,0)").run();
    const ig = stub("instagram", async () => []);
    useMetaState(null, JSON.stringify({ ig: { until: NOW + HOUR, strikes: 1 } }), null);
    try {
      await runInsights(env, NOW);
    } finally {
      useMetaState(null, null, null);
    }
    expect(ig).toHaveBeenCalledTimes(1);
    expect(ig.mock.calls[0][1].id).not.toBe("dm");
    const tried = JSON.parse((await getSetting(env.DB, "hub_insights_tried"))!);
    expect(tried.dm).toBeUndefined();
  });

  it("caps a run's fetches: calls past 300 are refused, no account starts past 250, fetch is restored", async () => {
    const env = makeEnv();
    const ids = [await add(env, "instagram", "@a"), await add(env, "instagram", "@b")];
    await seen(env, ids);
    let real = 0;
    const fake = vi.fn(async () => (real++, new Response("{}")));
    vi.stubGlobal("fetch", fake);
    const refused: string[] = [];
    const ig = stub("instagram", async () => {
      for (let i = 0; i < 400; i++) await fetch("https://graph.facebook.com/x").catch((e: Error) => refused.push(e.message));
      throw new Error("budget");
    });
    try {
      await runInsights(env, NOW);
      expect(globalThis.fetch).toBe(fake);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(ig).toHaveBeenCalledTimes(1);
    expect(real).toBe(300);
    expect(refused).toHaveLength(100);
    expect(new Set(refused)).toEqual(new Set(["budget"]));
    const { results } = await env.DB.prepare("SELECT status FROM hub_accounts").all<{ status: string }>();
    expect(results.every((r) => r.status === "ok")).toBe(true);
  });
});
