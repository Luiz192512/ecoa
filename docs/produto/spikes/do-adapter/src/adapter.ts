// D1Database over a Durable Object's SQLite (ctx.storage.sql): the surface src/ uses, nothing more.
// Used by src/ (grep, 2026-12-16): prepare().bind().first()/all()/run(), batch([...]) with per-statement results,
// meta.changes. Not used by src/ but covered because D1 has them: first(col), raw(), meta.last_row_id, exec().
// Not covered (src/ never calls them): withSession(), dump().

type Value = ArrayBuffer | string | number | null;

// D1 says "D1_ERROR: ..." on every failure, and DB_BLIP in src/health.ts keys retries on that prefix.
const d1Error = (e: unknown) => new Error(`D1_ERROR: ${e instanceof Error ? e.message : String(e)}`, { cause: e });

// D1's bind rules: booleans become 1/0, byte views become blobs, undefined and objects are refused.
function value(v: unknown): Value {
  if (v === null || typeof v === "string" || typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v instanceof ArrayBuffer) return v;
  if (ArrayBuffer.isView(v)) return v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) as ArrayBuffer;
  throw new Error(`D1_TYPE_ERROR: Type '${typeof v}' not supported for value '${String(v)}'`);
}

export class Stmt {
  constructor(
    private readonly sql: SqlStorage,
    readonly query: string,
    private readonly params: Value[] = [],
  ) {}

  bind(...params: unknown[]): Stmt {
    return new Stmt(this.sql, this.query, params.map(value));
  }

  // Synchronous, so batch() can run it inside transactionSync. The cursor is drained before changes() is read.
  runSync(): D1Result<Record<string, unknown>> {
    const t0 = performance.now();
    try {
      const c = this.sql.exec(this.query, ...this.params);
      const results = c.toArray();
      // rowsWritten counts index and trigger writes too; D1's meta.changes is sqlite3_changes(), the statement's own rows.
      const own = c.rowsWritten > 0 ? this.sql.exec("SELECT changes() AS n, last_insert_rowid() AS id").one() : { n: 0, id: 0 };
      return {
        success: true,
        results,
        meta: {
          changes: Number(own.n),
          last_row_id: Number(own.id),
          rows_read: c.rowsRead,
          rows_written: c.rowsWritten,
          changed_db: c.rowsWritten > 0,
          duration: performance.now() - t0,
          size_after: this.sql.databaseSize,
        },
      } as unknown as D1Result<Record<string, unknown>>;
    } catch (e) {
      throw d1Error(e);
    }
  }

  async all<T>(): Promise<D1Result<T>> {
    return this.runSync() as unknown as D1Result<T>;
  }
  async run<T>(): Promise<D1Result<T>> {
    return this.runSync() as unknown as D1Result<T>;
  }
  async first<T>(column?: string): Promise<T | null> {
    const row = this.runSync().results[0] ?? null;
    if (column === undefined || row === null) return row as T | null;
    if (!(column in row)) throw new Error(`D1_COLUMN_NOTFOUND: Column not found (${column})`);
    return row[column] as T;
  }
  async raw<T = unknown[]>(opts: { columnNames?: boolean } = {}): Promise<T[]> {
    try {
      const c = this.sql.exec(this.query, ...this.params);
      const rows = [...c.raw()] as T[];
      return opts.columnNames ? [c.columnNames as T, ...rows] : rows;
    } catch (e) {
      throw d1Error(e);
    }
  }
}

export function d1OverDO(storage: DurableObjectStorage): D1Database {
  const sql = storage.sql;
  return {
    prepare: (query: string) => new Stmt(sql, query),
    // D1 runs a batch as one transaction: any failure rolls back every statement. transactionSync gives exactly that.
    batch: async (stmts: Stmt[]) => {
      try {
        return storage.transactionSync(() => stmts.map((s) => s.runSync()));
      } catch (e) {
        throw String(e).startsWith("Error: D1_") ? e : d1Error(e);
      }
    },
    // Several statements in one string, like schema.sql and the migrations. No transaction here: a migration runner
    // wraps the call in transactionSync to make a file all-or-nothing (measured by the /ddl route in worker.ts).
    // ctx.storage.sql.exec throws "SQL code did not contain a statement." on a comment after the last `;` (4 files in
    // migrations/ end that way), AFTER running every statement before it. So the comment-only tail is dropped first.
    // shortcut: only `--` tails are dropped; a trailing /* */ comment would still throw. Upgrade if a migration ends so.
    exec: async (query: string) => {
      const t0 = performance.now();
      try {
        sql.exec(query.replace(/;(\s*--[^\n]*)+\s*$/, ";"));
      } catch (e) {
        throw d1Error(e);
      }
      // shortcut: D1 reports how many statements ran; ctx.storage.sql does not say. Nothing in src/ reads it.
      return { count: -1, duration: performance.now() - t0 };
    },
  } as unknown as D1Database;
}
