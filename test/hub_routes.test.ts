import { describe, expect, it } from "vitest";
import { makeD1 } from "./d1shim";
import { ensureDmAccount, listAccounts, saveWorkspace } from "../src/hub/accounts";
import { hubRoute } from "../src/hub/routes";
import type { HubEnv } from "../src/hub/types";

const makeEnv = () => ({ DB: makeD1() }) as unknown as HubEnv;
const req = (path: string, method = "GET") => new Request(`https://x${path}`, method === "POST" ? { method, body: new URLSearchParams({ name: "X", color: "#123456" }) } : undefined);

describe("hub routes", () => {
  it("only answers /admin/hub paths", async () => {
    expect(await hubRoute(makeEnv(), req("/admin/hubx"), "/admin/hubx", "admin")).toBeNull();
    expect(await hubRoute(makeEnv(), req("/admin/inbox"), "/admin/inbox", "admin")).toBeNull();
  });

  it("refuses a POST from the review role and keeps the data unchanged", async () => {
    const env = makeEnv();
    const res = await hubRoute(env, req("/admin/hub/workspaces", "POST"), "/admin/hub/workspaces", "review");
    expect(res!.status).toBe(403);
    const { results } = await env.DB.prepare("SELECT name FROM hub_workspaces").all<{ name: string }>();
    expect(results.map((r) => r.name)).toEqual(["Principal"]);
  });

  it("answers 404 for routes reserved for later phases", async () => {
    for (const p of ["/admin/hub/accounts", "/admin/hub/oauth/linkedin/callback", "/admin/hub/compose", "/admin/hub/analytics", "/admin/hub/nope"]) {
      expect((await hubRoute(makeEnv(), req(p), p, "admin"))!.status).toBe(404);
    }
  });
});

describe("the DM account follows FewChat's connected account", () => {
  it("moves the DM flag when the owner reconnects with another Instagram account, and renames on a new handle", async () => {
    const env = makeEnv();
    const set = (k: string, v: string) => env.DB.prepare("INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = ?2").bind(k, v).run();
    await set("ig_account_id", "111");
    await ensureDmAccount(env.DB, "old", 1);
    await set("ig_account_id", "222");
    await ensureDmAccount(env.DB, "new", 2);
    const accs = await listAccounts(env.DB);
    expect(accs.filter((a) => a.dmEngine).map((a) => a.externalId)).toEqual(["222"]);
    expect(accs.find((a) => a.externalId === "111")!.dmEngine).toBe(false);
    await ensureDmAccount(env.DB, "renamed", 3);
    expect((await listAccounts(env.DB)).find((a) => a.externalId === "222")!.name).toBe("@renamed");
  });
});

describe("workspace colors", () => {
  it("never stores anything but #rrggbb", async () => {
    const env = makeEnv();
    await expect(saveWorkspace(env.DB, { name: "X", color: "red;background:url(//x)" }, 1)).rejects.toThrow(/#rrggbb/);
  });
});
