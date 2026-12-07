import { afterEach, describe, expect, it, vi } from "vitest";
import { makeD1 } from "./d1shim";
import { ensureDmAccount, getAccount, loadTokens, saveAccount } from "../src/hub/accounts";
import { importKey, open } from "../src/hub/crypto";
import { adapters } from "../src/hub/net";
import { refreshTokens, refreshTokensHourly, storeTokens } from "../src/hub/refresh";
import type { HubEnv, Network, NetworkAdapter, TokenSet } from "../src/hub/types";
import { getSetting, setSetting } from "../src/db";

const SECRET = btoa(String.fromCharCode(...new Uint8Array(32).fill(9)));
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 7, 12);
const makeEnv = (extra: Partial<HubEnv> = {}) => ({ DB: makeD1(), HUB_TOKEN_KEY: SECRET, ...extra }) as unknown as HubEnv;

const originals = new Map<Network, NetworkAdapter["refresh"]>();
function stub(network: Network, fn: NetworkAdapter["refresh"]) {
  const a = adapters[network]!;
  if (!originals.has(network)) originals.set(network, a.refresh);
  a.refresh = vi.fn(fn);
  return a.refresh as ReturnType<typeof vi.fn>;
}
const pushes: string[] = [];
afterEach(() => {
  for (const [n, fn] of originals) adapters[n]!.refresh = fn;
  originals.clear();
  vi.unstubAllGlobals();
  pushes.length = 0;
});
function stubNtfy() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      pushes.push(String((init?.headers as Record<string, string>).Title));
      return new Response("ok");
    }),
  );
}

async function add(env: HubEnv, network: Network, name: string, expiresAt: number | null) {
  return saveAccount(env.DB, "default", { network, externalId: name, name, avatarUrl: null, scopes: [], tokenExpiresAt: expiresAt }, { access: `tok-${name}`, expiresAt }, await importKey(SECRET), 1);
}
const row = (env: HubEnv, id: string) => env.DB.prepare("SELECT token_sealed, token_expires_at, status, updated_at FROM hub_accounts WHERE id = ?").bind(id).first<{ token_sealed: string; token_expires_at: number; status: string; updated_at: number }>();
const errors = (env: HubEnv) => env.DB.prepare("SELECT kind, ref, detail FROM errors").all<{ kind: string; ref: string; detail: string }>().then((r) => r.results);

describe("refreshTokens", () => {
  it("stores a new token bound to the same account and keeps a limited status", async () => {
    const env = makeEnv();
    const id = await add(env, "linkedin", "marina", NOW + 2 * DAY);
    await env.DB.prepare("UPDATE hub_accounts SET status = 'limited' WHERE id = ?").bind(id).run();
    const fresh: TokenSet = { access: "tok-new", refresh: "r-new", expiresAt: NOW + 60 * DAY };
    const spy = stub("linkedin", async (_env, t) => (t.access === "tok-marina" ? fresh : null));
    expect(await refreshTokens(env, NOW)).toEqual({ refreshed: 1, reconnect: 0, failed: 0 });
    expect(spy).toHaveBeenCalledTimes(1);
    const r = (await row(env, id))!;
    expect(r).toMatchObject({ token_expires_at: NOW + 60 * DAY, status: "limited", updated_at: NOW });
    const key = await importKey(SECRET);
    expect(JSON.parse(await open(r.token_sealed, key, id))).toEqual(fresh);
    expect(await loadTokens(env.DB, id, key)).toEqual(fresh);
    await expect(open(r.token_sealed, key, "another-id")).rejects.toThrow();
  });

  it("leaves the row alone when the adapter hands back the same token", async () => {
    const env = makeEnv();
    const id = await add(env, "instagram", "@loja", NOW + 3 * DAY);
    const before = await row(env, id);
    stub("instagram", async (_env, t) => t);
    expect(await refreshTokens(env, NOW)).toEqual({ refreshed: 0, reconnect: 0, failed: 0 });
    expect(await row(env, id)).toEqual({ ...before, updated_at: NOW }); // only the attempt is recorded
  });

  it("skips tokens far from expiry, without expiry, or already waiting on a reconnect", async () => {
    const env = makeEnv();
    await add(env, "instagram", "@longe", NOW + 30 * DAY);
    await add(env, "facebook", "pagina", null);
    const r = await add(env, "linkedin", "parado", NOW - DAY);
    await env.DB.prepare("UPDATE hub_accounts SET status = 'reconnect' WHERE id = ?").bind(r).run();
    const spies = [stub("instagram", async () => null), stub("facebook", async () => null), stub("linkedin", async () => null)];
    expect(await refreshTokens(env, NOW)).toEqual({ refreshed: 0, reconnect: 0, failed: 0 });
    for (const s of spies) expect(s).not.toHaveBeenCalled();
  });

  it("marks reconnect on null and alerts once per run", async () => {
    const env = makeEnv({ ALERT_TOPIC: "topic" });
    stubNtfy();
    const a = await add(env, "linkedin", "a", NOW + DAY);
    const b = await add(env, "linkedin", "b", NOW - DAY); // already expired: one try, then reconnect
    stub("linkedin", async () => null);
    expect(await refreshTokens(env, NOW)).toEqual({ refreshed: 0, reconnect: 2, failed: 0 });
    expect((await getAccount(env.DB, a))!.status).toBe("reconnect");
    expect((await getAccount(env.DB, b))!.status).toBe("reconnect");
    expect(pushes).toEqual(["Ecoa: 2 conta(s) precisam reconectar"]);
    // Next run: nothing left to try, no new alert.
    expect(await refreshTokens(env, NOW + 2 * 3_600_000)).toEqual({ refreshed: 0, reconnect: 0, failed: 0 });
    expect(pushes).toHaveLength(1);
  });

  it("an expired token handed back unchanged goes to reconnect", async () => {
    const env = makeEnv();
    const id = await add(env, "instagram", "@velha", NOW - DAY);
    stub("instagram", async (_env, t) => t);
    expect(await refreshTokens(env, NOW)).toEqual({ refreshed: 0, reconnect: 1, failed: 0 });
    expect((await getAccount(env.DB, id))!.status).toBe("reconnect");
  });

  it("logs a throw without the token and goes on with the next account", async () => {
    const env = makeEnv();
    const first = await add(env, "facebook", "primeira", NOW + DAY);
    const second = await add(env, "linkedin", "segunda", NOW + 2 * DAY);
    stub("facebook", async () => {
      throw new Error("facebook 500 on refresh");
    });
    stub("linkedin", async () => ({ access: "tok-x", expiresAt: NOW + 60 * DAY }));
    expect(await refreshTokens(env, NOW)).toEqual({ refreshed: 1, reconnect: 0, failed: 1 });
    expect((await getAccount(env.DB, first))!.status).toBe("ok");
    expect((await getAccount(env.DB, second))!.tokenExpiresAt).toBe(NOW + 60 * DAY);
    const errs = await errors(env);
    expect(errs).toHaveLength(1);
    expect(errs[0]).toMatchObject({ kind: "hub-refresh", ref: "facebook" });
    expect(errs[0].detail).toContain("facebook 500 on refresh");
    expect(JSON.stringify(errs)).not.toContain("tok-");
  });

  it("never touches the DM account", async () => {
    const env = makeEnv();
    await setSetting(env.DB, "ig_account_id", "999");
    await setSetting(env.DB, "ig_token", "IG-dm-token");
    await ensureDmAccount(env.DB, "loja", 1);
    await env.DB.prepare("UPDATE hub_accounts SET token_expires_at = ? WHERE dm_engine = 1").bind(NOW - DAY).run();
    const spy = stub("instagram", async () => null);
    expect(await refreshTokens(env, NOW)).toEqual({ refreshed: 0, reconnect: 0, failed: 0 });
    expect(spy).not.toHaveBeenCalled();
    expect((await env.DB.prepare("SELECT status FROM hub_accounts WHERE dm_engine = 1").first<{ status: string }>())!.status).toBe("ok");
  });

  it("renews nothing without HUB_TOKEN_KEY, logs once per run and alerts once an hour", async () => {
    const env = makeEnv({ ALERT_TOPIC: "topic" });
    stubNtfy();
    const id = await add(env, "linkedin", "sem", NOW + DAY);
    delete env.HUB_TOKEN_KEY;
    const spy = stub("linkedin", async () => null);
    expect(await refreshTokens(env, NOW)).toEqual({ refreshed: 0, reconnect: 0, failed: 0 });
    expect(await refreshTokens(env, NOW + 1000)).toEqual({ refreshed: 0, reconnect: 0, failed: 0 });
    expect(spy).not.toHaveBeenCalled();
    expect((await getAccount(env.DB, id))!.status).toBe("ok");
    expect(pushes).toEqual(["Ecoa: falta a chave HUB_TOKEN_KEY, os tokens não serão renovados"]);
    const errs = await errors(env);
    expect(errs).toHaveLength(2);
    expect(errs[0]).toMatchObject({ kind: "hub-refresh", ref: null });
    expect(errs[0].detail).toContain("HUB_TOKEN_KEY is not set");
  });

  it("stays quiet without HUB_TOKEN_KEY when no account has a token to renew", async () => {
    const env = makeEnv({ ALERT_TOPIC: "topic", HUB_TOKEN_KEY: undefined });
    stubNtfy();
    await setSetting(env.DB, "ig_account_id", "999");
    await ensureDmAccount(env.DB, "loja", 1);
    expect(await refreshTokens(env, NOW)).toEqual({ refreshed: 0, reconnect: 0, failed: 0 });
    expect(pushes).toEqual([]);
    expect(await errors(env)).toEqual([]);
  });

  it("marks reconnect right away when the sealed token can't be opened", async () => {
    const env = makeEnv();
    const id = await add(env, "linkedin", "trancada", NOW + DAY);
    env.HUB_TOKEN_KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7))); // another key
    const spy = stub("linkedin", async () => null);
    expect(await refreshTokens(env, NOW)).toEqual({ refreshed: 0, reconnect: 1, failed: 0 });
    expect(spy).not.toHaveBeenCalled();
    expect((await getAccount(env.DB, id))!.status).toBe("reconnect");
    const errs = await errors(env);
    expect(errs).toHaveLength(1);
    expect(errs[0].detail).toContain("sealed token could not be opened");
    expect(JSON.stringify(errs)).not.toContain("tok-");
  });

  it("an account that keeps throwing doesn't starve the others across runs", async () => {
    const env = makeEnv();
    // 20 broken accounts expire first and fill a run; the healthy one is 21st by expiry.
    for (let i = 0; i < 20; i++) await add(env, "facebook", `quebrada${i}`, NOW + DAY + i);
    const ok = await add(env, "linkedin", "saudavel", NOW + 2 * DAY);
    const broken = stub("facebook", async () => {
      throw new Error("facebook 500 on refresh");
    });
    const healthy = stub("linkedin", async () => ({ access: "tok-novo", expiresAt: NOW + 60 * DAY }));
    expect(await refreshTokens(env, NOW)).toEqual({ refreshed: 0, reconnect: 0, failed: 20 });
    expect(healthy).not.toHaveBeenCalled();
    expect(await refreshTokens(env, NOW + 3_600_000)).toEqual({ refreshed: 1, reconnect: 0, failed: 19 });
    expect(healthy).toHaveBeenCalledTimes(1);
    expect(broken).toHaveBeenCalledTimes(39);
    expect((await getAccount(env.DB, ok))!.tokenExpiresAt).toBe(NOW + 60 * DAY);
  });

  it("handles at most 20 accounts per run, soonest expiry first", async () => {
    const env = makeEnv();
    for (let i = 0; i < 25; i++) await add(env, "linkedin", `c${String(i).padStart(2, "0")}`, NOW + DAY + i * 1000);
    const seen: string[] = [];
    stub("linkedin", async (_env, t) => {
      seen.push(t.access);
      return { access: `${t.access}-2`, expiresAt: NOW + 60 * DAY };
    });
    expect(await refreshTokens(env, NOW)).toEqual({ refreshed: 20, reconnect: 0, failed: 0 });
    expect(seen).toEqual(Array.from({ length: 20 }, (_, i) => `tok-c${String(i).padStart(2, "0")}`));
    // The rest come in the next run.
    expect(await refreshTokens(env, NOW)).toEqual({ refreshed: 5, reconnect: 0, failed: 0 });
  });
});

describe("storeTokens", () => {
  it("sets ok from ok or reconnect, never over limited", async () => {
    const env = makeEnv();
    const key = await importKey(SECRET);
    for (const [status, want] of [["ok", "ok"], ["reconnect", "ok"], ["limited", "limited"]]) {
      const id = await add(env, "linkedin", `s-${status}`, NOW + DAY);
      await env.DB.prepare("UPDATE hub_accounts SET status = ? WHERE id = ?").bind(status, id).run();
      await storeTokens(env.DB, id, { access: "tok-z", expiresAt: NOW + 60 * DAY }, key, NOW);
      expect((await getAccount(env.DB, id))!.status).toBe(want);
    }
  });
});

describe("refreshTokensHourly", () => {
  it("runs at most once an hour", async () => {
    const env = makeEnv();
    await add(env, "linkedin", "h", NOW + DAY);
    const spy = stub("linkedin", async (_env, t) => t);
    await refreshTokensHourly(env, NOW);
    await refreshTokensHourly(env, NOW + 59 * 60_000);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(await getSetting(env.DB, "hub_refresh_at")).toBe(String(NOW));
    await refreshTokensHourly(env, NOW + 3_600_000);
    expect(spy).toHaveBeenCalledTimes(2);
  });
});
