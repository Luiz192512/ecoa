import { describe, expect, it } from "vitest";
import { makeD1 } from "./d1shim";
import { importKey, open, seal } from "../src/hub/crypto";
import { ensureDmAccount, getAccount, listAccounts, listWorkspaces, loadTokens, saveAccount, saveWorkspace, setStatus } from "../src/hub/accounts";

const SECRET = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));

describe("hub crypto", () => {
  it("round-trips and never stores the plain token", async () => {
    const key = await importKey(SECRET);
    const sealed = await seal("EAAsecret-token", key);
    expect(sealed.startsWith("v1.")).toBe(true);
    expect(sealed).not.toContain("EAAsecret");
    expect(await open(sealed, key)).toBe("EAAsecret-token");
  });

  it("uses a fresh IV each time", async () => {
    const key = await importKey(SECRET);
    expect(await seal("x", key)).not.toBe(await seal("x", key));
  });

  it("refuses a wrong key and a tampered value", async () => {
    const sealed = await seal("tok", await importKey(SECRET));
    const other = await importKey(btoa(String.fromCharCode(...new Uint8Array(32).fill(9))));
    await expect(open(sealed, other)).rejects.toThrow();
    const [v, iv, ct] = sealed.split(".");
    const flipped = ct.slice(0, -2) + (ct.at(-2) === "A" ? "B" : "A") + ct.at(-1);
    await expect(open(`${v}.${iv}.${flipped}`, await importKey(SECRET))).rejects.toThrow();
  });

  it("rejects a missing or short key", async () => {
    await expect(importKey(undefined)).rejects.toThrow(/HUB_TOKEN_KEY/);
    await expect(importKey(btoa("short"))).rejects.toThrow(/32 bytes/);
  });
});

describe("hub accounts", () => {
  it("starts with the default workspace", async () => {
    const db = makeD1();
    expect((await listWorkspaces(db)).map((w) => w.name)).toEqual(["Principal"]);
  });

  it("saves, reconnects in place and loads sealed tokens", async () => {
    const db = makeD1();
    const key = await importKey(SECRET);
    const ws = await saveWorkspace(db, { name: "Marca B", color: "#ff0000" }, 1);
    const draft = { network: "linkedin" as const, externalId: "urn:li:person:1", name: "Eu", avatarUrl: null, scopes: ["w_member_social"], tokenExpiresAt: 99 };
    const id = await saveAccount(db, ws, draft, { access: "a1", expiresAt: 99 }, key, 10);
    await setStatus(db, id, "reconnect", 11);
    const again = await saveAccount(db, "default", { ...draft, name: "Eu 2" }, { access: "a2", expiresAt: 199 }, key, 12);
    expect(again).toBe(id);
    const acc = await getAccount(db, id);
    expect(acc).toMatchObject({ workspaceId: ws, name: "Eu 2", status: "ok", scopes: ["w_member_social"], dmEngine: false });
    expect((await loadTokens(db, id, key))?.access).toBe("a2");
    const raw = await db.prepare("SELECT token_sealed FROM hub_accounts WHERE id = ?").bind(id).first<{ token_sealed: string }>();
    expect(raw!.token_sealed).not.toContain("a2");
    expect(await listAccounts(db, ws)).toHaveLength(1);
  });

  it("lists FewChat's Instagram account as the DM account using its live token", async () => {
    const db = makeD1();
    await ensureDmAccount(db, "me", 1); // nothing connected yet
    expect(await listAccounts(db)).toHaveLength(0);
    await db.batch([
      db.prepare("INSERT INTO settings (key, value) VALUES ('ig_account_id', '178')"),
      db.prepare("INSERT INTO settings (key, value) VALUES ('ig_token', 'IGtok')"),
    ]);
    await ensureDmAccount(db, "me", 2);
    await ensureDmAccount(db, "me", 3);
    const [acc] = await listAccounts(db);
    expect(acc).toMatchObject({ network: "instagram", externalId: "178", name: "@me", workspaceId: "default", dmEngine: true });
    expect((await loadTokens(db, acc.id, null))?.access).toBe("IGtok");
    expect(await listAccounts(db)).toHaveLength(1);
  });
});
