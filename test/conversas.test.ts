import { describe, expect, it } from "vitest";
import { makeD1 } from "./d1shim";
import * as db from "../src/db";
import { ConversasCurbside } from "../src/index";
import type { Env } from "../src/setter";
import { ORIGIN } from "./brand";

const T0 = Date.parse("2026-10-28T22:00:00Z");
const MIN = 60_000;

const tag = (d1: D1Database, id: string, name: string) => d1.prepare(`INSERT INTO lead_tags (subscriber_id, tag, created_at) VALUES (?1, ?2, ?3)`).bind(id, name, T0).run();
const listar = (d1: D1Database) => new ConversasCurbside({} as ExecutionContext, { DB: d1 } as Env).listar();

describe("conversations shared with Curbside", () => {
  it("lists a prospect thread with its dates, tags, inbox link and only the latest reply", async () => {
    const d1 = makeD1();
    await db.recordEcho(d1, "11", "secret opener", "m1", T0);
    await db.recordEcho(d1, "11", "secret follow-up", "m2", T0 + MIN);
    await db.recordInbound(d1, { subscriber_id: "11", username: "shop.one", first_name: "Sam", text: "secret answer", mid: "m3" }, T0 + 2 * MIN);
    await tag(d1, "11", "prospecto");
    await tag(d1, "11", "quente");

    const out = await listar(d1);

    expect(out).toStrictEqual([
      { usuario: "shop.one", primeiraEm: T0, respondidaEm: T0 + 2 * MIN, etiquetas: ["prospecto", "quente"], link: `${ORIGIN}/admin/inbox/11`, ultimaResposta: "secret answer" },
    ]);
    expect(JSON.stringify(out)).not.toMatch(/opener|follow-up/);
  });

  it("leaves out untagged, test and group threads", async () => {
    const d1 = makeD1();
    await db.recordEcho(d1, "11", "hi", "m1", T0);
    await tag(d1, "11", "prospecto");
    await db.recordEcho(d1, "22", "hi", "m2", T0);
    await tag(d1, "22", "buyer");
    await db.recordEcho(d1, "33", "hi", "m3", T0);
    await db.recordInbound(d1, { subscriber_id: "44", username: "me", first_name: null, text: "SETTERTEST", mid: "m4" }, T0);
    await tag(d1, "44", "prospecto");
    await db.recordEcho(d1, "g:55", "hi", "m5", T0);
    await tag(d1, "g:55", "prospecto");

    expect((await listar(d1)).map((c) => c.link)).toEqual([`${ORIGIN}/admin/inbox/11`]);
  });

  it("puts the latest activity first and stops at 200", async () => {
    const d1 = makeD1();
    for (let i = 1; i <= 201; i++) {
      await db.recordEcho(d1, String(i), "hi", `m${i}`, T0 + i * MIN);
      await tag(d1, String(i), "prospecto");
    }
    await db.recordInbound(d1, { subscriber_id: "2", username: null, first_name: null, text: "back", mid: "r" }, T0 + 500 * MIN);

    const out = await listar(d1);

    expect(out).toHaveLength(200);
    expect(out[0].link).toBe(`${ORIGIN}/admin/inbox/2`);
    expect(out[1]).toStrictEqual({ usuario: null, primeiraEm: T0 + 201 * MIN, respondidaEm: null, etiquetas: ["prospecto"], link: `${ORIGIN}/admin/inbox/201`, ultimaResposta: null });
    expect(out.some((c) => c.link.endsWith("/1"))).toBe(false);
  });
});
