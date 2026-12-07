import { describe, expect, it } from "vitest";
import { makeD1 } from "./d1shim";
import { listWorkspaces, saveAccount, saveWorkspace } from "../src/hub/accounts";
import { importKey } from "../src/hub/crypto";
import type { HubEnv } from "../src/hub/types";
import { workspacesPage, workspacesPost } from "../src/hub/ui/workspaces";

const makeEnv = () => ({ DB: makeD1() }) as unknown as HubEnv;
const URL_ = "https://x/admin/hub/workspaces";
const post = (env: HubEnv, fields: Record<string, string>) => workspacesPost(env, new Request(URL_, { method: "POST", body: new URLSearchParams(fields) }));
const html = async (env: HubEnv, who: "admin" | "review" = "admin") => (await workspacesPage(env, new Request(URL_), who)).text();

describe("Marcas page", () => {
  it("lists the default brand with its empty state and the create form", async () => {
    const out = await html(makeEnv());
    expect(out).toContain("Principal");
    expect(out).toContain("Nenhuma conta conectada ainda. Conectar contas chega na próxima fase.");
    expect(out).toContain('action="/admin/hub/workspaces"');
    expect(out).not.toMatch(new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`)); // no en or em dash in the UI
  });

  it("shows accounts as chips with network and status", async () => {
    const env = makeEnv();
    const key = await importKey(btoa(String.fromCharCode(...new Uint8Array(32).fill(7))));
    const id = await saveAccount(env.DB, "default", { network: "linkedin", externalId: "u1", name: "Eu no LinkedIn", avatarUrl: null, scopes: [], tokenExpiresAt: null }, { access: "a", expiresAt: null }, key, 1);
    await env.DB.prepare("UPDATE hub_accounts SET status = 'reconnect' WHERE id = ?").bind(id).run();
    const out = await html(env);
    expect(out).toContain("Eu no LinkedIn");
    expect(out).toContain("LinkedIn");
    expect(out).toContain("Reconectar");
    expect(out).not.toContain("Nenhuma conta conectada ainda");
  });

  it("creates a brand and redirects 303", async () => {
    const env = makeEnv();
    const res = await post(env, { name: "  Marca B  ", color: "#FF0000" });
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("https://x/admin/hub/workspaces");
    expect((await listWorkspaces(env.DB)).map((w) => [w.name, w.color])).toContainEqual(["Marca B", "#ff0000"]);
  });

  it("renames and recolors an existing brand", async () => {
    const env = makeEnv();
    expect((await post(env, { id: "default", name: "Loja", color: "#00ff00" })).status).toBe(303);
    expect(await listWorkspaces(env.DB)).toMatchObject([{ id: "default", name: "Loja", color: "#00ff00" }]);
    expect((await post(env, { id: "nope", name: "X", color: "#00ff00" })).status).toBe(400);
  });

  it("refuses a bad name or color with 400 and a message", async () => {
    const env = makeEnv();
    const blank = await post(env, { name: "   ", color: "#123456" });
    expect(blank.status).toBe(400);
    expect(await blank.text()).toContain("O nome precisa ter de 1 a 60 caracteres.");
    expect((await post(env, { name: "a".repeat(61), color: "#123456" })).status).toBe(400);
    const color = await post(env, { name: "Ok", color: "red" });
    expect(color.status).toBe(400);
    expect(await color.text()).toContain("Escolha uma cor válida");
    expect(await listWorkspaces(env.DB)).toHaveLength(1);
  });

  it("escapes brand names", async () => {
    const env = makeEnv();
    await saveWorkspace(env.DB, { name: "<script>alert(1)</script>", color: "#123456" }, 5);
    const out = await html(env);
    expect(out).not.toContain("<script>alert(1)");
    expect(out).toContain("&#60;script&#62;");
  });

  it("is read-only for the review login", async () => {
    const out = await html(makeEnv(), "review");
    expect(out).toContain("Principal");
    expect(out).not.toContain("<form");
  });
});
