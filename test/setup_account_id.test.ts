// scripts/setup.mjs fills R2_ACCOUNT_ID when the config has no account id (one account on the login, or
// CLOUDFLARE_ACCOUNT_ID), so the REPLACE marker never blocks a deploy. Runs the real script on a scratch copy with a
// stand-in wrangler.
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const ID = "0123456789abcdef0123456789abcdef";
const CONFIG = {
  worker_name: "fewchat",
  cloudflare_account_id: "",
  database_id: "db-1",
  instagram_app_id: "123",
  link: "https://example.com",
  url: "https://fewchat.me.workers.dev",
  instagram_handle: "loja",
  business_name: "Loja",
  website: "example.com",
  contact_email: "a@example.com",
  community_name: "Loja",
  skool_slugs: [],
};
const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

function preflight(whoami: string, extraEnv: Record<string, string> = {}, config: object = CONFIG) {
  const dir = mkdtempSync(join(tmpdir(), "ecoa-setup-"));
  dirs.push(dir);
  mkdirSync(join(dir, "scripts"));
  mkdirSync(join(dir, "src"));
  mkdirSync(join(dir, "node_modules", "wrangler", "bin"), { recursive: true });
  cpSync("scripts/setup.mjs", join(dir, "scripts", "setup.mjs"));
  cpSync("templates", join(dir, "templates"), { recursive: true });
  writeFileSync(join(dir, "node_modules", "wrangler", "bin", "wrangler.js"), `process.stdout.write(${JSON.stringify(whoami)});`);
  writeFileSync(join(dir, "fewchat.config.json"), JSON.stringify(config));
  const env = { ...process.env, ...extraEnv };
  if (!extraEnv.CLOUDFLARE_ACCOUNT_ID) delete env.CLOUDFLARE_ACCOUNT_ID;
  const r = spawnSync(process.execPath, [join(dir, "scripts", "setup.mjs"), "preflight"], { encoding: "utf8", env });
  return { status: r.status, out: r.stdout + r.stderr, wrangler: readFileSync(join(dir, "wrangler.jsonc"), "utf8"), config: JSON.parse(readFileSync(join(dir, "fewchat.config.json"), "utf8")) };
}

describe("setup: Cloudflare account id", () => {
  it("takes the only account wrangler lists", () => {
    const r = preflight(`│ Account Name │ Account ID │\n│ Minha conta │ ${ID} │\n`);
    expect(r.status, r.out).toBe(0);
    expect(r.config.cloudflare_account_id).toBe(ID);
    expect(r.wrangler).toContain(`"R2_ACCOUNT_ID": "${ID}"`);
  });

  it("takes CLOUDFLARE_ACCOUNT_ID when set", () => {
    const r = preflight("", { CLOUDFLARE_ACCOUNT_ID: ID });
    expect(r.status, r.out).toBe(0);
    expect(r.wrangler).not.toContain("REPLACE_CLOUDFLARE_ACCOUNT_ID");
  });

  it("leaves the marker (and refuses) with several accounts and no choice", () => {
    const r = preflight(`│ A │ ${ID} │\n│ B │ ${"f".repeat(32)} │\n`);
    expect(r.status).toBe(1);
    expect(r.wrangler).toContain("REPLACE_CLOUDFLARE_ACCOUNT_ID");
  });
});

describe("setup: own domain", () => {
  it("adds the route and keeps workers.dev", () => {
    const r = preflight("", { CLOUDFLARE_ACCOUNT_ID: ID }, { ...CONFIG, domain: "app.example.com" });
    expect(r.wrangler).toContain('"routes": [{ "pattern": "app.example.com", "custom_domain": true }]');
    expect(r.wrangler).toContain('"workers_dev": true');
  });
  it("adds nothing without one", () => {
    expect(preflight("", { CLOUDFLARE_ACCOUNT_ID: ID }).wrangler).not.toContain('"routes"');
  });
});
