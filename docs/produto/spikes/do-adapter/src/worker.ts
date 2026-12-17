// F0 spike: one Durable Object class `Tenant` runs the FewChat schema and real src/ functions on its own SQLite,
// through the adapter. The front Worker only routes; `DB` here is a LOCAL D1 used to compare query plans.
// Every route answers JSON. run.mjs drives them; see README.md.
import { DurableObject } from "cloudflare:workers";
import { AsyncLocalStorage } from "node:async_hooks";
import { d1OverDO } from "./adapter";
// Real engine code, unchanged, bundled from the repo's src/.
import * as engine from "../../../../../src/db";
import { leadsNeedingFollowUp, resumeManualPauses } from "../../../../../src/autonomy";
import { refreshProfiles } from "../../../../../src/profiles";

type Env = { TENANT: DurableObjectNamespace<Tenant>; DB: D1Database };

// Q6: module state. If two objects share an isolate, both see the same counter and the same ISOLATE tag.
let moduleCounter = 0;
let isolate = ""; // random values are refused at global scope, so it is drawn on first use
const ISOLATE = () => (isolate ||= crypto.randomUUID().slice(0, 8));
// Q5: per-execution context, the seam report 05 (5.1) wants for src/meta.ts's module state.
const als = new AsyncLocalStorage<string>();

const json = (x: unknown, status = 200) => new Response(JSON.stringify(x, null, 1), { status, headers: { "content-type": "application/json" } });
const err = (e: unknown) => (e instanceof Error ? e.message : String(e));
// Both engines refuse EXPLAIN with unbound parameters (node:sqlite binds NULL), so every parameter gets NULL.
// SQLite's count: ?N sets the index, a bare ? takes the next one. shortcut: a '?' inside a string literal would count too.
function nulls(s: string): null[] {
  let i = 0, max = 0;
  for (const m of s.matchAll(/\?(\d+)?/g)) max = Math.max(max, (i = m[1] ? Number(m[1]) : i + 1));
  return Array(max).fill(null);
}

export class Tenant extends DurableObject<Env> {
  db: D1Database;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.db = d1OverDO(ctx.storage);
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const op = url.pathname.split("/")[3];
    const n = Number(url.searchParams.get("n") ?? 1000);
    const sql = this.ctx.storage.sql;
    try {
      switch (op) {
        // Q1/Q7: schema.sql then every migration, in the order run.mjs sends (name order, like scripts/setup.mjs:426).
        case "migrate": {
          const files = (await req.json()) as { name: string; sql: string }[];
          const t0 = Date.now();
          const out = [];
          for (const f of files) {
            const t = Date.now();
            try {
              await this.db.exec(f.sql);
              out.push({ name: f.name, ok: true, ms: Date.now() - t });
            } catch (e) {
              out.push({ name: f.name, ok: false, error: err(e) });
            }
          }
          let version: unknown;
          try {
            version = sql.exec("SELECT sqlite_version() AS v").one().v;
          } catch (e) {
            version = `refused: ${err(e)}`; // the object's SQL authorizer blocks it (measured)
          }
          return json({ files: out, totalMs: Date.now() - t0, tables: sql.exec("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table'").one().n, sqlite: version });
        }
        // Raw ctx.storage.sql.exec of each string, no adapter: for probing what the object's SQLite accepts.
        case "sql": {
          const stmts = (await req.json()) as string[];
          return json(stmts.map((s) => {
            try {
              return { sql: s, rows: sql.exec(s).toArray() };
            } catch (e) {
              return { sql: s, error: err(e) };
            }
          }));
        }
        // A file whose 2nd statement fails: without a transaction the 1st stays; inside transactionSync nothing stays.
        case "ddl": {
          const bad = (t: string) => `CREATE TABLE ${t}_a (x); CREATE TABLE ${t}_a (x); CREATE TABLE ${t}_b (x);`;
          const has = (t: string) => sql.exec("SELECT name FROM sqlite_master WHERE name LIKE ?", `${t}_%`).toArray().map((r) => r.name);
          const tag = `ddl${Date.now() % 100000}`;
          let plainErr = "", txErr = "";
          try { sql.exec(bad(`${tag}p`)); } catch (e) { plainErr = err(e); }
          try { this.ctx.storage.transactionSync(() => sql.exec(bad(`${tag}t`))); } catch (e) { txErr = err(e); }
          return json({ plain: { error: plainErr, left: has(`${tag}p`) }, inTransactionSync: { error: txErr, left: has(`${tag}t`) } });
        }
        case "api": return json(await this.apiChecks());
        case "engine": return json(await this.engineSmoke());
        case "rollback": return json(await this.rollback());
        case "plans": {
          const stmts = (await req.json()) as string[];
          return json(stmts.map((s) => {
            try {
              return sql.exec(`EXPLAIN QUERY PLAN ${s}`, ...nulls(s)).toArray().map((r) => r.detail).join(" | ");
            } catch (e) {
              return `ERROR ${err(e)}`;
            }
          }));
        }
        // Q4: n queries in one request, one statement each, through the adapter.
        case "loop": {
          const t0 = Date.now();
          let i = 0;
          try {
            for (; i < n; i++) await this.db.prepare("SELECT ?1 + 1 AS x").bind(i).first();
          } catch (e) {
            return json({ n, done: i, error: err(e) });
          }
          return json({ n, done: i, ms: Date.now() - t0 });
        }
        // Q7: n point reads by primary key on leads (filled by bulk first).
        case "reads": {
          const t0 = Date.now();
          for (let i = 0; i < n; i++) await this.db.prepare("SELECT * FROM leads WHERE subscriber_id = ?1").bind(`bulk-${i % 1000}`).first();
          return json({ n, ms: Date.now() - t0 });
        }
        // Q7: one batch inserting n leads (each insert also fires no trigger: leads_pick_up_last needs a message).
        case "bulk": {
          sql.exec("DELETE FROM leads WHERE subscriber_id LIKE 'bulk-%'");
          const t0 = Date.now();
          const stmts = Array.from({ length: n }, (_, i) =>
            this.db.prepare("INSERT INTO leads (subscriber_id, first_name, created_at) VALUES (?1, ?2, ?3)").bind(`bulk-${i}`, `Lead ${i}`, Date.now()),
          );
          const res = await this.db.batch(stmts);
          return json({ n, ms: Date.now() - t0, changes: res.reduce((a, r) => a + r.meta.changes, 0) });
        }
        // Q5: hold a context across an await; the caller interleaves two objects.
        case "als": {
          const tag = url.searchParams.get("tag")!;
          const wait = Number(url.searchParams.get("wait") ?? 50);
          return json(await als.run(tag, async () => {
            const before = als.getStore();
            await new Promise((r) => setTimeout(r, wait));
            await this.db.prepare("SELECT 1").first(); // and through the adapter
            await scheduler.wait(1);
            return { object: this.ctx.id.toString().slice(0, 8), sent: tag, before, after: als.getStore() };
          }));
        }
        case "counter": return json({ object: this.ctx.id.toString().slice(0, 8), isolate: ISOLATE(), counter: ++moduleCounter });
        // Q8: the alarm stands in for a client's cron; it re-arms itself `times` times.
        case "alarm": {
          sql.exec("CREATE TABLE IF NOT EXISTS spike_alarm (n INTEGER PRIMARY KEY, scheduled INTEGER, fired INTEGER, drafts INTEGER)");
          sql.exec("DELETE FROM spike_alarm");
          await this.ctx.storage.put("alarm_left", Number(url.searchParams.get("times") ?? 3));
          const at = Date.now() + Number(url.searchParams.get("ms") ?? 2000);
          await this.ctx.storage.put("alarm_at", at);
          await this.ctx.storage.setAlarm(at);
          return json({ scheduled: at });
        }
        case "alarm-log": return json({ log: sql.exec("SELECT * FROM spike_alarm ORDER BY n").toArray(), pending: await this.ctx.storage.getAlarm() });
        default: return json({ error: `unknown op ${op}` }, 404);
      }
    } catch (e) {
      return json({ error: err(e), stack: (e as Error)?.stack }, 500);
    }
  }

  // Q8: what a per-client cron tick would do: a real engine query on this client's tables, then re-arm.
  async alarm(): Promise<void> {
    const at = (await this.ctx.storage.get<number>("alarm_at")) ?? 0;
    const drafts = await engine.leadsNeedingDraft(this.db, Date.now(), 45_000, false);
    this.ctx.storage.sql.exec("INSERT INTO spike_alarm (scheduled, fired, drafts) VALUES (?, ?, ?)", at, Date.now(), drafts.length);
    const left = ((await this.ctx.storage.get<number>("alarm_left")) ?? 1) - 1;
    await this.ctx.storage.put("alarm_left", left);
    if (left > 0) {
      const next = Date.now() + 1000;
      await this.ctx.storage.put("alarm_at", next);
      await this.ctx.storage.setAlarm(next);
    }
  }

  // Q1: every method and result field the adapter promises, checked against what D1 does.
  async apiChecks() {
    const d = this.db;
    const checks: { name: string; ok: boolean; got?: unknown }[] = [];
    const check = (name: string, ok: boolean, got?: unknown) => checks.push({ name, ok, got });
    const id = `api-${Date.now()}`;
    const ins = await d.prepare("INSERT INTO leads (subscriber_id, created_at) VALUES (?1, ?2)").bind(id, 1).run();
    check("run() INSERT meta.changes = 1", ins.meta.changes === 1, ins.meta);
    check("run() INSERT meta.last_row_id > 0 (rowid table)", ins.meta.last_row_id > 0, ins.meta.last_row_id);
    const dup = await d.prepare("INSERT OR IGNORE INTO leads (subscriber_id, created_at) VALUES (?1, ?2)").bind(id, 1).run();
    check("run() INSERT OR IGNORE on a duplicate: meta.changes = 0", dup.meta.changes === 0, dup.meta.changes);
    // messages_touch_lead (migrations/inbox.sql:10) updates leads on every message insert: changes must stay 1, not 2.
    const msg = await d.prepare("INSERT INTO messages (subscriber_id, role, text, created_at) VALUES (?1, 'lead', 'oi', ?2)").bind(id, 2).run();
    check("run() with a trigger firing: meta.changes counts only the statement's rows", msg.meta.changes === 1, { meta: msg.meta });
    check("trigger ran: leads.last_msg_id set", (await d.prepare("SELECT last_msg_id FROM leads WHERE subscriber_id = ?1").bind(id).first<number>("last_msg_id")) === msg.meta.last_row_id);
    const upd = await d.prepare("UPDATE leads SET first_name = ?2 WHERE subscriber_id = ?1 OR subscriber_id = ?1 || 'x'").bind(id, "Ana").run();
    check("numbered params ?1 reused, UPDATE meta.changes", upd.meta.changes === 1, upd.meta.changes);
    const none = await d.prepare("UPDATE leads SET first_name = 'z' WHERE subscriber_id = 'nobody'").run();
    check("UPDATE matching nothing: meta.changes = 0", none.meta.changes === 0, none.meta.changes);
    const sel = await d.prepare("SELECT 1").run();
    check("SELECT after writes: meta.changes = 0 (not the last write's)", sel.meta.changes === 0, sel.meta.changes);
    const row = await d.prepare("SELECT subscriber_id, first_name FROM leads WHERE subscriber_id = ?1").bind(id).first<{ first_name: string }>();
    check("first() row", row?.first_name === "Ana", row);
    check("first(col)", (await d.prepare("SELECT first_name FROM leads WHERE subscriber_id = ?1").bind(id).first("first_name")) === "Ana");
    check("first() no row = null", (await d.prepare("SELECT 1 FROM leads WHERE 0").first()) === null);
    const all = await d.prepare("SELECT ?1 AS a, ?2 AS b, ?3 AS c, ?4 AS d").bind(true, false, null, 2.5).all<Record<string, unknown>>();
    check("all().results, booleans bound as 1/0, null, float", JSON.stringify(all.results) === '[{"a":1,"b":0,"c":null,"d":2.5}]', all.results);
    const plain = await d.prepare("SELECT ? AS a, ? AS b").bind("x", 7).first();
    check("anonymous ? params", JSON.stringify(plain) === '{"a":"x","b":7}', plain);
    check("raw()", JSON.stringify(await d.prepare("SELECT 1 AS a, 'b' AS b").raw()) === '[[1,"b"]]');
    check("raw({columnNames})", JSON.stringify(await d.prepare("SELECT 1 AS a, 'b' AS b").raw({ columnNames: true })) === '[["a","b"],[1,"b"]]');
    const blob = await d.prepare("SELECT length(?1) AS n").bind(new Uint8Array([1, 2, 3])).first("n");
    check("Uint8Array bound as blob", blob === 3, blob);
    try {
      await d.prepare("SELECT ?1").bind(undefined).first();
      check("undefined refused like D1", false);
    } catch (e) {
      check("undefined refused like D1", /D1_TYPE_ERROR/.test(err(e)), err(e));
    }
    try {
      await d.prepare("INSERT INTO leads (subscriber_id, created_at) VALUES (?1, 1)").bind(id).run();
      check("SQL error carries D1_ERROR (DB_BLIP in src/health.ts)", false);
    } catch (e) {
      check("SQL error carries D1_ERROR (DB_BLIP in src/health.ts)", /^D1_ERROR/.test(err(e)), err(e));
    }
    const b = await d.batch([
      d.prepare("UPDATE leads SET first_name = 'Bia' WHERE subscriber_id = ?1 RETURNING subscriber_id").bind(id),
      d.prepare("SELECT first_name FROM leads WHERE subscriber_id = ?1").bind(id),
    ]);
    check("batch(): one D1Result per statement, RETURNING rows, later statement sees earlier write", b.length === 2 && b[0].results.length === 1 && (b[1].results[0] as { first_name: string }).first_name === "Bia" && b[0].meta.changes === 1, b.map((r) => ({ results: r.results, changes: r.meta.changes })));
    let explicitTx = "";
    try {
      this.ctx.storage.sql.exec("BEGIN");
      this.ctx.storage.sql.exec("COMMIT");
      explicitTx = "accepted";
    } catch (e) {
      explicitTx = err(e);
    }
    check("BEGIN through sql.exec is refused (so batch must use transactionSync)", explicitTx !== "accepted", explicitTx);
    return { passed: checks.filter((c) => c.ok).length, total: checks.length, checks };
  }

  // Q2: a batch whose second statement fails must leave nothing behind, through the adapter and through the async API.
  async rollback() {
    const d = this.db;
    const sql = this.ctx.storage.sql;
    sql.exec("DELETE FROM leads WHERE subscriber_id LIKE 'rb-%'");
    const count = () => sql.exec("SELECT COUNT(*) AS n FROM leads WHERE subscriber_id LIKE 'rb-%'").one().n;
    let batchError = "";
    try {
      await d.batch([
        d.prepare("INSERT INTO leads (subscriber_id, created_at) VALUES ('rb-1', 1)"),
        d.prepare("INSERT INTO leads (subscriber_id, created_at) VALUES ('rb-1', 1)"), // primary key clash
        d.prepare("INSERT INTO leads (subscriber_id, created_at) VALUES ('rb-3', 1)"),
      ]);
    } catch (e) {
      batchError = err(e);
    }
    const afterBatch = count();
    // storage.transaction(): async, may await inside; a throw rolls back the SQL writes too.
    let txError = "";
    try {
      await this.ctx.storage.transaction(async () => {
        sql.exec("INSERT INTO leads (subscriber_id, created_at) VALUES ('rb-tx', 1)");
        await this.ctx.storage.get("anything");
        throw new Error("boom after an await");
      });
    } catch (e) {
      txError = err(e);
    }
    const afterTx = count();
    // Control: a good batch commits.
    await d.batch([d.prepare("INSERT INTO leads (subscriber_id, created_at) VALUES ('rb-ok1', 1)"), d.prepare("INSERT INTO leads (subscriber_id, created_at) VALUES ('rb-ok2', 1)")]);
    return { batchError, rowsAfterFailedBatch: afterBatch, txError, rowsAfterFailedTransaction: afterTx, rowsAfterGoodBatch: count() };
  }

  // Q1: the real engine, unchanged, on this object's SQLite. Records every SQL it sends, for the plan comparison.
  async engineSmoke() {
    const seen: string[] = [];
    const spy = { prepare: (s: string) => (seen.push(s), this.db.prepare(s)), batch: this.db.batch.bind(this.db) } as unknown as D1Database;
    const now = Date.now();
    const out: Record<string, unknown> = {};
    const step = async (name: string, f: () => Promise<unknown>) => {
      try {
        out[name] = (await f()) ?? "ok";
      } catch (e) {
        out[name] = `ERROR ${err(e)}`;
      }
    };
    await step("setSetting/getSetting", async () => (await engine.setSetting(spy, "autopilot", "true"), engine.getSetting(spy, "autopilot")));
    await step("recordInbound", () => engine.recordInbound(spy, { subscriber_id: "eng-1", username: "ana", first_name: "Ana", text: "quero saber", mid: `mid-${now}` }, now - 60_000));
    await step("recordInbound again (same mid: dedupe)", () => engine.recordInbound(spy, { subscriber_id: "eng-1", username: "ana", first_name: "Ana", text: "quero saber", mid: `mid-${now}` }, now - 60_000));
    await step("leadsNeedingDraft", async () => (await engine.leadsNeedingDraft(spy, now, 45_000, false)).map((l) => l.subscriber_id));
    await step("recordEcho (batch, RETURNING, destructured)", () => engine.recordEcho(spy, "eng-1", "oi, tudo bem?", `echo-${now}`, now));
    await step("history", async () => (await engine.history(spy, "eng-1")).map((m) => `${m.role}:${m.text}`));
    await step("markRead", () => engine.markRead(spy, "eng-1"));
    await step("setLeadStatus", async () => (await engine.setLeadStatus(spy, "eng-1", "paused", "manual_reply"), (await engine.getLead(spy, "eng-1"))?.status));
    await step("leadsNeedingFollowUp", async () => (await leadsNeedingFollowUp(spy, now, false)).length);
    await step("resumeManualPauses", () => resumeManualPauses(spy, now));
    // Its two seeks run, but no lead is due (profile just saved), so it never calls Instagram.
    await step("refreshProfiles (no lead due: no network call)", async () => {
      await engine.setSetting(spy, "ig_token", "IGAAspike");
      await this.db.prepare("UPDATE leads SET profile_at = ?1").bind(now).run();
      return refreshProfiles({ DB: spy } as never, now);
    });
    return { results: out, sql: [...new Set(seen)] };
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const [, scope, name] = url.pathname.split("/");
    if (scope === "t" && name) return env.TENANT.get(env.TENANT.idFromName(name)).fetch(req);
    // Q3: the same statements' plans on the local D1.
    if (scope === "d1" && name === "plans") {
      const stmts = (await req.json()) as string[];
      const out = [];
      for (const s of stmts) {
        try {
          const { results } = await env.DB.prepare(`EXPLAIN QUERY PLAN ${s}`).bind(...nulls(s)).all<{ detail: string }>();
          out.push(results.map((r) => r.detail).join(" | "));
        } catch (e) {
          out.push(`ERROR ${err(e)}`);
        }
      }
      return json(out);
    }
    if (scope === "d1" && name === "error") {
      // What D1's own errors look like, to compare with the adapter's prefix.
      try {
        await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('x', 1), ('x', 2)").run();
        return json({ error: null });
      } catch (e) {
        const version = await env.DB.prepare("SELECT sqlite_version() AS v").first("v").catch((x) => `refused: ${err(x)}`);
        return json({ error: err(e), version });
      }
    }
    return json({ error: "routes: /t/<object>/<op>, /d1/plans, /d1/error" }, 404);
  },
};
