/**
 * d1.mts — the app's D1 database `hieuchuhan-app` (binding APP_DB) from a script, through wrangler.
 *
 * `--local` works on the local database that `next dev` uses (.wrangler/, or D1_PERSIST_TO); without it, on the one on
 * Cloudflare (needs Cloudflare credentials). Also the few helpers that read and write rows exactly, types and NULLs
 * included, shared by db.mts and turso-to-d1.mts.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const DB_NAME = "hieuchuhan-app";
export const target = process.argv.includes("--local") ? "--local" : "--remote";
/** D1 refuses a statement over 100,000 bytes. */
const MAX_STATEMENT = 90_000;
const PAGE = 5000;

export type Row = Record<string, unknown>;
/** Any database that can answer a SELECT: D1 through wrangler, or libSQL. */
export type Reader = (sql: string) => Promise<Row[]>;

function wrangler(args: string[]): string {
  const persist = target === "--local" && process.env.D1_PERSIST_TO ? ["--persist-to", process.env.D1_PERSIST_TO] : [];
  try {
    return execFileSync("npx", ["wrangler", ...args, ...persist], {
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 256 * 1024 * 1024,
      timeout: 600_000,
    });
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string; message: string };
    // The message of execFileSync repeats the whole command, which can hold rows.
    throw new Error(`wrangler d1 failed: ${`${err.stderr ?? ""}${err.stdout ?? ""}`.trim().slice(-2000) || "no output"}`);
  }
}

const json = (out: string) => JSON.parse(out.slice(out.search(/^[[{]/m)));

export const query: Reader = async (sql) => json(wrangler(["d1", "execute", DB_NAME, target, "--yes", "--json", "--command", sql]))[0].results;

/** Statements from a file: applied whole or not at all. The file holds rows, so it is private and removed after. */
export function runStatements(statements: string[]): void {
  const dir = mkdtempSync(path.join(tmpdir(), "d1-"));
  try {
    const file = path.join(dir, "statements.sql");
    writeFileSync(file, `${statements.join(";\n")};\n`, { mode: 0o600 });
    wrangler(["d1", "execute", DB_NAME, target, "--yes", "--file", file]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The Time Travel bookmark of the database as it is now (not for a local one). */
export function bookmark(): string | null {
  return target === "--local" ? null : json(wrangler(["d1", "time-travel", "info", DB_NAME, "--json"])).bookmark;
}

export interface Table {
  name: string;
  sql: string;
  columns: string[];
  /** Primary key columns in key order; empty without one. */
  key: string[];
  /** Tables it references. */
  parents: string[];
}

const id = (name: string) => `"${name.replace(/"/g, '""')}"`;

/** Every table of the database, referenced ones first, and the statements of its other objects (indexes). */
export async function schema(read: Reader): Promise<{ tables: Table[]; others: string[] }> {
  const objects = (await read("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY name"))
    .filter((o) => !/^(sqlite_|_cf_|_litestream|libsql_)/.test(o.name as string));
  const tables: Table[] = [];
  for (const o of objects.filter((o) => o.type === "table")) {
    const name = o.name as string;
    const cols = await read(`SELECT name, pk FROM pragma_table_info('${name}')`);
    const parents = await read(`SELECT "table" AS t FROM pragma_foreign_key_list('${name}')`);
    tables.push({
      name,
      sql: o.sql as string,
      columns: cols.map((c) => c.name as string),
      key: cols.filter((c) => Number(c.pk) > 0).sort((a, b) => Number(a.pk) - Number(b.pk)).map((c) => c.name as string),
      parents: [...new Set(parents.map((p) => p.t as string))].filter((p) => p !== name),
    });
  }
  const sorted: Table[] = [];
  const add = (t: Table) => {
    if (sorted.includes(t)) return;
    for (const p of t.parents) { const parent = tables.find((x) => x.name === p); if (parent) add(parent); }
    sorted.push(t);
  };
  tables.forEach(add);
  return { tables: sorted, others: objects.filter((o) => o.type !== "table").map((o) => o.sql as string) };
}

/** A value with its SQLite type, so 2 and 2.0, or NULL and '', stay different. */
export type Cell = [type: "null" | "integer" | "real" | "text" | "blob", value: string | number | null];

/** Every row of a table in the order it was inserted. */
export async function cells(read: Reader, table: Table): Promise<Cell[][]> {
  const select = table.columns.map((c, i) => `typeof(${id(c)}) AS t${i}, CASE typeof(${id(c)}) WHEN 'blob' THEN hex(${id(c)}) ELSE ${id(c)} END AS v${i}`).join(", ");
  const out: Cell[][] = [];
  let after = 0;
  for (;;) {
    const page = await read(`SELECT rowid AS r, ${select} FROM ${id(table.name)} WHERE rowid > ${after} ORDER BY rowid LIMIT ${PAGE}`);
    for (const row of page) out.push(table.columns.map((_, i) => [row[`t${i}`], row[`v${i}`]] as Cell));
    if (page.length < PAGE) return out;
    after = Number(page.at(-1)!.r);
  }
}

const quoted = (v: string) => `'${v.replace(/'/g, "''")}'`;

export function literal([type, v]: Cell): string {
  if (type === "null") return "NULL";
  if (type === "text") return quoted(String(v));
  if (type === "blob") return `X'${v}'`;
  const s = String(v);
  return type === "real" && !/[.eE]/.test(s) ? `${s}.0` : s;
}

export const where = (table: Table, row: Cell[], columns: string[] = table.key) =>
  columns.map((c) => `${id(c)} IS ${literal(row[table.columns.indexOf(c)])}`).join(" AND ");

/** The INSERT of one row; a row too long for one statement gets its long texts appended piece by piece. */
export function insert(table: Table, row: Cell[]): string[] {
  const statement = (values: string[]) => `INSERT INTO ${id(table.name)} (${table.columns.map(id).join(", ")}) VALUES (${values.join(", ")})`;
  const whole = statement(row.map(literal));
  if (Buffer.byteLength(whole) <= MAX_STATEMENT) return [whole];
  const long = row.map((c, i) => c[0] === "text" && Buffer.byteLength(literal(c)) > 1000 && !table.key.includes(table.columns[i]));
  if (!table.key.length || !long.some(Boolean)) throw new Error(`a row of ${table.name} is too long for one statement`);
  const out = [statement(row.map((c, i) => (long[i] ? "''" : literal(c))))];
  row.forEach((c, i) => {
    if (!long[i]) return;
    const chars = [...String(c[1])];
    // At most 4 bytes a character, so a piece stays under the limit even with every quote doubled.
    for (let at = 0; at < chars.length; at += 20_000) {
      out.push(`UPDATE ${id(table.name)} SET ${id(table.columns[i])} = ${id(table.columns[i])} || ${quoted(chars.slice(at, at + 20_000).join(""))} WHERE ${where(table, row)}`);
    }
  });
  return out;
}
