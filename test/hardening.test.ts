import { describe, expect, it } from "vitest";
import { makeD1 } from "./d1shim";
import worker from "../src/index";
import { samePassword } from "../src/admin";
import { sessionCookie } from "../src/session";
import { clickRef } from "../src/flows";
import type { Env } from "../src/setter";

const makeEnv = () => ({ DB: makeD1(), ADMIN_PASSWORD: "right", REVIEW_PASSWORD: "", META_APP_SECRET: "s", INBOUND_SECRET: "i", SKOOL_LINK: "https://x.co" }) as unknown as Env;
const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
const get = (env: Env, path: string, headers: Record<string, string> = {}) => worker.fetch(new Request(`https://x${path}`, { headers }), env, ctx);
const login = (env: Env, password: string) =>
  worker.fetch(new Request("https://x/login", { method: "POST", body: new URLSearchParams({ password }), headers: { "CF-Connecting-IP": "1.2.3.4" } }), env, ctx);

describe("hardening", () => {
  it("logout and a password change end the sessions already handed out", async () => {
    const env = makeEnv();
    const cookie = async () => (await sessionCookie(env, Date.now())).split(";")[0];
    let c = await cookie();
    expect((await get(env, "/login", { Cookie: c })).status).toBe(302);
    await get(env, "/logout", { Cookie: c });
    expect((await get(env, "/login", { Cookie: c })).status).toBe(200);
    c = await cookie();
    env.ADMIN_PASSWORD = "changed";
    expect((await get(env, "/login", { Cookie: c })).status).toBe(200);
  });

  it("ten wrong passwords lock the address out, the right one included, on the form and on basic auth", async () => {
    const env = makeEnv();
    for (let i = 0; i < 10; i++) expect((await login(env, "no")).status).toBe(403);
    expect((await login(env, "right")).status).toBe(403);
    const basic = await get(env, "/admin/settings", { Authorization: `Basic ${btoa("a:right")}`, "CF-Connecting-IP": "1.2.3.4" });
    expect(basic.status).toBe(401);
  });

  it("an unset REVIEW_PASSWORD matches nothing and doesn't stop wrong passwords from counting toward the lockout", async () => {
    expect(samePassword("anything", undefined as unknown as string)).toBe(false);
    expect(samePassword("", undefined as unknown as string)).toBe(false);
    expect(samePassword("", "")).toBe(false);
    const env = makeEnv();
    delete (env as { REVIEW_PASSWORD?: string }).REVIEW_PASSWORD;
    const basic = (pass: string) => get(env, "/admin/settings", { Authorization: `Basic ${btoa(`a:${pass}`)}`, "CF-Connecting-IP": "5.6.7.8" });
    for (let i = 0; i < 10; i++) expect((await basic("no")).status).toBe(401);
    expect((await basic("right")).status).toBe(401); // locked out: the failures were counted
  });

  it("console pages can't be framed by other sites, and the socket only takes a same-origin upgrade", async () => {
    const env = makeEnv();
    expect((await get(env, "/login")).headers.get("Content-Security-Policy")).toBe("frame-ancestors 'self'");
    const auth = { Authorization: `Basic ${btoa("a:right")}` };
    expect((await get(env, "/admin/live/ws", auth)).status).toBe(403);
    expect((await get(env, "/admin/live/ws", { ...auth, Upgrade: "websocket", Origin: "https://evil.example" })).status).toBe(403);
  });

  it("a click link without this Worker's tag goes nowhere", async () => {
    const env = makeEnv();
    await env.DB.prepare(`INSERT INTO flow_sends (id, trigger_id, subscriber_id, node_id, part, url, status, created_at) VALUES (1, 1, '1', 'm', 0, 'https://x.co/a', 'sent', 0)`).run();
    expect((await get(env, "/f/1.000000000000")).status).toBe(404);
    expect((await get(env, `/f/${await clickRef(env.DB, 1)}`)).headers.get("Location")).toBe("https://x.co/a");
  });
});
