import { describe, expect, it } from "vitest";
import { makeD1 } from "./d1shim";
import { getConfig } from "../src/settings";
import worker from "../src/index";
import type { Env } from "../src/setter";

const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;
const makeEnv = (): Env => ({
  DB: makeD1(),
  ANTHROPIC_API_KEY: "test",
  MANYCHAT_API_KEY: "mc",
  INBOUND_SECRET: "s",
  ADMIN_PASSWORD: "pw",
  REVIEW_PASSWORD: "rv",
  AI: {} as Ai,
  SKOOL_LINK: "https://www.skool.com/your-community/about",
  AUTOPILOT: "false",
  REPLY_DELAY_MIN_S: "0",
  REPLY_DELAY_MAX_S: "0",
  TRANSPORT: "meta",
  META_IG_APP_ID: "100000000000001",
  META_APP_SECRET: "appsecret",
  META_VERIFY_TOKEN: "vt",
});
const req = (method: string, site?: string) =>
  new Request("https://x/admin/settings", {
    method,
    body: method === "POST" ? new URLSearchParams({ section: "general", skool_link: "https://evil.example/x" }) : undefined,
    headers: { Authorization: `Basic ${btoa("me:pw")}`, ...(site ? { "Sec-Fetch-Site": site } : {}) },
  });

describe("/admin CSRF check", () => {
  it("refuses a cross-site or same-site POST with 403 and changes nothing", async () => {
    const env = makeEnv();
    const r = await worker.fetch(req("POST", "cross-site"), env, ctx);
    expect(r.status).toBe(403);
    expect((await getConfig(env)).skool_link).not.toBe("https://evil.example/x");
  });

  it("refuses a sibling subdomain too", async () => {
    const env = makeEnv();
    const r = await worker.fetch(req("POST", "same-site"), env, ctx);
    expect(r.status).toBe(403);
    expect((await getConfig(env)).skool_link).not.toBe("https://evil.example/x");
  });

  it("lets same-origin, none and a missing header through", async () => {
    for (const site of ["same-origin", "none", undefined]) {
      const env = makeEnv();
      const r = await worker.fetch(req("POST", site), env, ctx);
      expect(r.status).toBe(303);
      expect((await getConfig(env)).skool_link).toBe("https://evil.example/x");
    }
  });

  it("leaves a cross-site GET alone (a link into the console still opens)", async () => {
    const r = await worker.fetch(req("GET", "cross-site"), makeEnv(), ctx);
    expect(r.status).toBe(200);
  });
});
