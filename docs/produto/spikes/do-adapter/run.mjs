// Drives the spike. `node run.mjs d1` (dev server stopped) builds the local D1 from schema.sql + migrations/;
// `node run.mjs` (dev server up on :8799) runs every check and writes out/results.json.
// Times are taken here, around each HTTP call: inside workerd, Date.now() only moves on I/O.
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const repo = fileURLToPath(new URL("../../../../", import.meta.url));
const BASE = "http://127.0.0.1:8799";
mkdirSync(here + "out", { recursive: true });

// Same files, same order as scripts/setup.mjs:426,443 (schema.sql, then migrations/ in name order), unchanged.
const files = [
  { name: "schema.sql", sql: readFileSync(repo + "schema.sql", "utf8") },
  ...readdirSync(repo + "migrations").filter((f) => f.endsWith(".sql")).sort().map((f) => ({ name: f, sql: readFileSync(repo + "migrations/" + f, "utf8") })),
];

if (process.argv[2] === "d1") {
  writeFileSync(here + "out/all.sql", files.map((f) => f.sql.trim()).join("\n\n") + "\n");
  // Local only: --local, and this folder's own .wrangler/ state.
  const out = execFileSync("npx", ["wrangler", "d1", "execute", "DB", "--local", "--file", "out/all.sql", "-y"], { cwd: here, encoding: "utf8", shell: true });
  console.log(out.split("\n").slice(-8).join("\n"));
  process.exit(0);
}

const call = async (path, body) => {
  const t0 = performance.now();
  const r = await fetch(BASE + path, body === undefined ? {} : { method: "POST", body: JSON.stringify(body) });
  const text = await r.text();
  const ms = performance.now() - t0;
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = { error: `not JSON (status ${r.status})`, text: text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 600) };
  }
  return { status: r.status, ms: Math.round(ms * 10) / 10, body: parsed };
};
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const run = Date.now().toString(36);
const out = { run, files: files.length };

// Q1 + Q7: migrations on 5 fresh objects.
const migr = [];
for (let i = 0; i < 5; i++) migr.push(await call(`/t/m${i}-${run}/migrate`, files));
out.migrate = { failed: migr[0].body.files?.filter((f) => !f.ok), tables: migr[0].body.tables, sqlite: migr[0].body.sqlite, clientMs: migr.map((m) => m.ms), insideMs: migr.map((m) => m.body.totalMs) };
const T = `/t/m0-${run}`;
out.api = (await call(`${T}/api`)).body;
out.engine = (await call(`${T}/engine`)).body;
out.rollback = (await call(`${T}/rollback`)).body;
out.ddl = (await call(`${T}/ddl`)).body;
// What raw ctx.storage.sql.exec (no adapter) says about the shapes found in migrations/ and the functions src/ needs.
out.rawProbes = (await call(`${T}/sql`, ["SELECT 1 AS a; -- trailing comment", "-- leading\nSELECT 1 AS a;", "SELECT sqlite_version()", "CREATE TEMP TABLE t_tmp (a)", "SELECT value FROM json_each('[1]')"])).body;

// Q3: every hot statement's plan, object vs local D1. m1 is freshly migrated and empty, like the local D1.
const hot = JSON.parse(readFileSync(here + "out/hot-queries.json", "utf8"));
const stmts = [...new Set([...Object.values(hot).flat(), ...(out.engine.sql ?? [])])];
const [doPlans, d1Plans] = [(await call(`/t/m1-${run}/plans`, stmts)).body, (await call(`/d1/plans`, stmts)).body];
// Third column: node:sqlite, the engine test/d1shim.ts runs and test/query_plans.test.ts asserts on.
const { DatabaseSync } = await import("node:sqlite");
const node = new DatabaseSync(":memory:");
for (const f of files) node.exec(f.sql);
const nodePlans = stmts.map((s) => {
  try {
    return node.prepare(`EXPLAIN QUERY PLAN ${s}`).all().map((r) => r.detail).join(" | ");
  } catch (e) {
    return `ERROR ${e.message}`;
  }
});
const rows = stmts.map((s, i) => ({ sql: s.replace(/\s+/g, " ").slice(0, 160), do: doPlans[i], d1: d1Plans[i], node: nodePlans[i] }));
const diffs = rows.filter((x) => x.do !== x.d1);
const errors = rows.filter((x) => [x.do, x.d1].some((p) => p.startsWith("ERROR")));
out.plans = {
  statements: stmts.length,
  identicalDoD1: stmts.length - diffs.length,
  identicalDoNode: rows.filter((x) => x.do === x.node).length,
  errors: errors.length,
  nodeSqlite: node.prepare("SELECT sqlite_version() AS v").get().v,
  diffs,
  diffsDoNode: rows.filter((x) => x.do !== x.node),
};
// The index each assertion in test/query_plans.test.ts:63-121 wants, checked on the object's plans (same group scoping).
const expect = [
  ["profile refresh (src/profiles.ts)", /profile_at IS NULL/, /SCAN leads USING INDEX leads_unprofiled/],
  ["profile refresh (src/profiles.ts)", /profile_at < \?1/, /SEARCH leads USING INDEX leads_by_profile/],
  ["home", /FROM leads l WHERE l\.created_at >= \?1/, /leads_by_created/],
  ["home", /FROM flow_sends s JOIN leads l[^]*s\.created_at < \?3/, /flow_sends_by_created/],
  ["home", /FROM flow_starts f JOIN triggers t/, /flow_starts_by_created/],
  ["inbox + ai page", /FROM clicks WHERE subscriber_id = \?1/, /clicks_by_lead/],
  ["inbox + ai page", /FROM leads l WHERE l\.status = 'flagged'/, /leads_flagged/],
  ["health", /FROM (comments|drafts) WHERE status = 'failed' AND created_at > \?1/, /comments_failed[^]*drafts_failed|drafts_failed[^]*comments_failed/],
];
out.plans.expectations = expect.flatMap(([g, q, want]) =>
  hot[g].filter((s) => q.test(s)).map((s) => ({ group: g, want: want.source, ok: want.test(doPlans[stmts.indexOf(s)]) })),
);
out.d1error = (await call(`/d1/error`)).body;

// Q4: n queries in one request.
out.loop = [];
for (const n of [0, 1000, 10000, 100000, 1000000]) {
  const r = await call(`${T}/loop?n=${n}`);
  out.loop.push({ n, status: r.status, clientMs: r.ms, ...r.body });
}

// Q7: 1000-row batch insert and 1000 point reads, 5 times each, plus an empty call for the HTTP overhead.
const rep = async (path) => {
  const xs = [];
  for (let i = 0; i < 5; i++) xs.push((await call(path)).ms);
  return { clientMs: xs, median: median(xs) };
};
out.cost = { overhead: await rep(`${T}/reads?n=0`), bulk1000: await rep(`${T}/bulk?n=1000`), reads1000: await rep(`${T}/reads?n=1000`) };

// Q5: two objects, interleaved, each holding its context across awaits of different lengths; plus two on one object.
const alsCalls = [["A", "a1", 300], ["B", "b1", 50], ["A", "a2", 10], ["B", "b2", 200], ["A", "a3", 120]];
out.als = (await Promise.all(alsCalls.map(([o, tag, wait]) => call(`/t/als${o}-${run}/als?tag=${tag}&wait=${wait}`)))).map((r) => r.body);
out.alsOk = out.als.every((r) => r.before === r.sent && r.after === r.sent);

// Q6: module counter seen from three objects in turn.
out.counter = [];
for (const o of ["A", "B", "A", "C", "B"]) out.counter.push((await call(`/t/cnt${o}-${run}/counter`)).body);

// Q8: an alarm 2 s out that re-arms itself twice.
const setAt = Date.now();
out.alarmSet = (await call(`${T}/alarm?ms=2000&times=3`)).body;
for (let i = 0; i < 40; i++) {
  await new Promise((r) => setTimeout(r, 500));
  const log = (await call(`${T}/alarm-log`)).body;
  out.alarm = { ...log, waitedMs: Date.now() - setAt };
  if ((log.log?.length ?? 0) >= 3) break;
}

writeFileSync(here + "out/results.json", JSON.stringify(out, null, 1));
console.log(JSON.stringify({ ...out, engine: { results: out.engine.results, sql: out.engine.sql?.length }, plans: { ...out.plans, diffs: out.plans.diffs.length } }, null, 1));
