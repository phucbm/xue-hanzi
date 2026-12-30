/**
 * d1.mts — the app's D1 database `hieuchuhan-app` (binding APP_DB) from a script, through wrangler.
 *
 * `--local` works on the local database that `next dev` uses (.wrangler/, or D1_PERSIST_TO); without it, on the one on
 * Cloudflare (needs Cloudflare credentials). Also the few helpers that read and write rows exactly, types and NULLs
 * included, shared by db.mts and turso-to-d1.mts.
 */
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

export const DB_NAME = "hieuchuhan-app";
export const target = process.argv.includes("--local") ? "--local" : "--remote";
/** D1 refuses a statement over 100,000 bytes. */
const MAX_STATEMENT = 90_000;
const PAGE = 5000;

export type Row = Record<string, unknown>;
/** Any database that can answer a SELECT: D1 through wrangler, or libSQL. */
export type Reader = (sql: string) => Promise<Row[]>;

async function wrangler(args: string[]): Promise<string> {
  const persist = target === "--local" && process.env.D1_PERSIST_TO ? ["--persist-to", process.env.D1_PERSIST_TO] : [];
  try {
    const { stdout } = await promisify(execFile)("npx", ["wrangler", ...args, ...persist], {
      encoding: "utf-8",
      maxBuffer: 256 * 1024 * 1024,
      timeout: 600_000,
    });
    return stdout;
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string };
    // The message of execFile repeats the whole command, which can hold rows.
    throw new Error(`wrangler d1 failed: ${`${err.stderr ?? ""}${err.stdout ?? ""}`.trim().slice(-2000) || "no output"}`);
  }
}

const json = (out: string) => JSON.parse(out.slice(out.search(/^[[{]/m)));

/** Several statements in one call: the rows of each. */
export async function queries(sql: string[]): Promise<Row[][]> {
  const out = await wrangler(["d1", "execute", DB_NAME, target, "--yes", "--json", "--command", sql.join("; ")]);
  return json(out).map((r: { results: Row[] }) => r.results);
}

export const query: Reader = async (sql) => (await queries([sql]))[0];

/** Statements from a file: applied whole or not at all. The file holds rows, so it is private and removed after. */
export async function runStatements(statements: string[]): Promise<void> {
  const dir = mkdtempSync(path.join(tmpdir(), "d1-"));
  try {
    const file = path.join(dir, "statements.sql");
    writeFileSync(file, `${statements.join(";\n")};\n`, { mode: 0o600 });
    await wrangler(["d1", "execute", DB_NAME, target, "--yes", "--file", file]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The Time Travel bookmark of the database as it is now (not for a local one). */
export async function bookmark(): Promise<string | null> {
  return target === "--local" ? null : json(await wrangler(["d1", "time-travel", "info", DB_NAME, "--json"])).bookmark;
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
export async function schema(read: Reader, many: (sql: string[]) => Promise<Row[][]> = (sql) => Promise.all(sql.map(read))): Promise<{ tables: Table[]; others: string[] }> {
  const objects = (await read("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY name"))
    .filter((o) => !/^(sqlite_|_cf_|_litestream|libsql_)/.test(o.name as string));
  const found = objects.filter((o) => o.type === "table");
  const info = found.length ? await many(found.flatMap((o) => [
    `SELECT name, pk FROM pragma_table_info('${o.name}')`,
    `SELECT "table" AS t FROM pragma_foreign_key_list('${o.name}')`,
  ])) : [];
  const tables: Table[] = found.map((o, i) => ({
    name: o.name as string,
    sql: o.sql as string,
    columns: info[2 * i].map((c) => c.name as string),
    key: info[2 * i].filter((c) => Number(c.pk) > 0).sort((a, b) => Number(a.pk) - Number(b.pk)).map((c) => c.name as string),
    parents: [...new Set(info[2 * i + 1].map((p) => p.t as string))].filter((p) => p !== o.name),
  }));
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
  if (type === "text") {
    if (String(v).includes("\0")) throw new Error("a text holds a NUL character: it can't be written as SQL");
    return quoted(String(v));
  }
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

/** The INSERTs of many rows, as few statements as fit under the limit. */
export function inserts(table: Table, rows: Cell[][]): string[] {
  const head = `INSERT INTO ${id(table.name)} (${table.columns.map(id).join(", ")}) VALUES `;
  const out: string[] = [];
  let group: string[] = [];
  let size = Buffer.byteLength(head);
  const flush = () => { if (group.length) out.push(head + group.join(", ")); group = []; size = Buffer.byteLength(head); };
  for (const row of rows) {
    const value = `(${row.map(literal).join(", ")})`;
    const n = Buffer.byteLength(value) + 2;
    if (size + n > MAX_STATEMENT) flush();
    if (Buffer.byteLength(head) + n > MAX_STATEMENT) out.push(...insert(table, row));
    else { group.push(value); size += n; }
  }
  flush();
  return out;
}
