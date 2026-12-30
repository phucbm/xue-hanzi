/**
 * turso-to-d1.mts — copies the app's data from Turso into the D1 database `hieuchuhan-app`. Turso is only read.
 *
 *   npx tsx --env-file=.env.local scripts/turso-to-d1.mts              full copy, then compare
 *   ... --check                    compare only: per table, the row count and a SHA-256 over all rows in key order
 *   ... --merge [--since <time>]   insert the rows D1 lacks and take the newer of two versions by its own time column;
 *                                  never delete. --since <ISO time>: only rows Turso saved after it, so a row deleted
 *                                  in D1 since then doesn't come back
 *   ... --local                    the local D1 instead of the one on Cloudflare
 *   ... --skip <table,table>       leave these tables out
 *
 * The full copy empties the copied tables and fills them again, in one transaction; it refuses when D1 holds a row
 * Turso doesn't. Before any write a dump of D1 is saved (db/dumps/). `--merge` leaves out `schema_migrations` and
 * `material_words` (the study repo writes that one to D1 itself).
 */
import { createClient } from "@libsql/client";
import { createHash } from "node:crypto";
import { saveDump } from "./db.mts";
import { cells, inserts, literal, queries, query, runStatements, schema, where, type Cell, type Reader, type Table } from "./d1.mts";

const argv = process.argv.slice(2);
const option = (name: string) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
const check = argv.includes("--check"), merge = argv.includes("--merge");
const since = option("--since");
const skip = new Set(option("--skip")?.split(",") ?? []);

/** When a row was last saved: the newest of these columns. */
const TIMES: Record<string, string[]> = {
  user_history: ["updated_at"],
  user_words: ["last_viewed_at"],
  ai_explanations: ["generated_at"],
  ai_usage_log: ["called_at"],
  notebook_groups: ["updated_at"],
  notebook_lyrics: ["updated_at"],
  word_etymology_links: ["updated_at"],
  flashcard_cards: ["created_at", "last_reviewed_at", "excluded_at", "flagged_hard_at"],
  flashcard_decks: ["updated_at"],
  flashcard_deck_cards: ["added_at"],
  flashcard_sessions: ["finished_at"],
  flashcard_review_log: ["reviewed_at"],
};
/** Unique besides the key: two rows with the same values are one thing, saved twice. */
const SAME: Record<string, string[]> = { flashcard_cards: ["user_id", "simp"], user_words: ["user_id", "simp"], notebook_lyrics: ["group_id"] };
const REFERENCES: Record<string, Record<string, string>> = {
  notebook_lyrics: { group_id: "notebook_groups" },
  flashcard_deck_cards: { deck_id: "flashcard_decks", card_id: "flashcard_cards" },
  flashcard_review_log: { card_id: "flashcard_cards", session_id: "flashcard_sessions" },
};

const url = process.env.TURSO_DATABASE_URL, authToken = process.env.TURSO_AUTH_TOKEN;
if (!url || !authToken) throw new Error("TURSO_DATABASE_URL and TURSO_AUTH_TOKEN are needed (.env.local)");
const client = createClient({ url, authToken });
const turso: Reader = async (sql) => {
  if (!sql.startsWith("SELECT ")) throw new Error("Turso is only read");
  return (await client.execute(sql)).rows as unknown as Record<string, unknown>[];
};

interface Pair { table: Table; from: Cell[][]; to: Cell[][]; isNew: boolean; indexes: string[] }

async function read(): Promise<Pair[]> {
  const [a, b] = await Promise.all([schema(turso), schema(query, queries)]);
  const out: Pair[] = [];
  for (const source of a.tables.filter((t) => !skip.has(t.name))) {
    const found = b.tables.find((t) => t.name === source.name);
    if (found && [...found.columns].sort().join() !== [...source.columns].sort().join()) throw new Error(`the columns of ${source.name} differ`);
    const table = found ?? source;
    const [from, to] = await Promise.all([cells(turso, table), found ? cells(query, table) : []]);
    const indexes = a.others.filter((s) => new RegExp(`\\sON\\s+"?${source.name}"?\\s*\\(`, "i").test(s));
    out.push({ table, from, to, isNew: !found, indexes });
  }
  return out;
}

const value = (table: Table, row: Cell[], column: string) => row[table.columns.indexOf(column)][1];
const keyOf = (table: Table, row: Cell[], columns = table.key.length ? table.key : table.columns) =>
  JSON.stringify(columns.map((c) => row[table.columns.indexOf(c)]));

const canonical = (table: Table, rows: Cell[][]) => rows.map((r) => `${keyOf(table, r)}\t${JSON.stringify(r)}`).sort();
const hash = (lines: string[]) => createHash("sha256").update(lines.join("\n")).digest("hex");

/** Lines of `a` that `b` doesn't have, counting repeats. */
function missing(a: string[], b: string[]): number {
  const left = new Map<string, number>();
  for (const l of b) left.set(l, (left.get(l) ?? 0) + 1);
  return a.filter((l) => { const n = left.get(l) ?? 0; if (n) left.set(l, n - 1); return !n; }).length;
}

function compare(pairs: Pair[]): boolean {
  let different = 0, total = 0;
  for (const { table, from, to } of pairs) {
    const a = canonical(table, from), b = canonical(table, to);
    const same = a.length === b.length && hash(a) === hash(b);
    if (!same) different++;
    total += from.length;
    console.log(`  ${table.name.padEnd(24)} Turso ${String(from.length).padStart(6)}  D1 ${String(to.length).padStart(6)}  ${same ? `same ${hash(a).slice(0, 12)}` : `DIFFERENT (only in Turso ${missing(a, b)}, only in D1 ${missing(b, a)})`}`);
  }
  console.log(`${different ? "✗" : "✓"} ${pairs.length} tables, ${total} rows in Turso, ${different} different`);
  return different === 0;
}

async function copy(pairs: Pair[]) {
  const extra = pairs.filter(({ table, from, to }) => {
    const known = new Set(from.map((r) => keyOf(table, r)));
    return table.name !== "schema_migrations" && to.some((r) => !known.has(keyOf(table, r)));
  });
  if (extra.length) throw new Error(`D1 holds rows Turso doesn't in ${extra.map((p) => p.table.name).join(", ")}: a full copy would delete them (use --merge)`);
  await saveDump("before-copy");
  await runStatements([
    ...pairs.filter((p) => p.isNew).flatMap((p) => [p.table.sql, ...p.indexes]),
    ...[...pairs].reverse().filter((p) => !p.isNew).map((p) => `DELETE FROM "${p.table.name}"`),
    ...pairs.flatMap((p) => inserts(p.table, p.from)),
  ]);
  console.log("✓ copied");
}

async function mergeRows(pairs: Pair[]) {
  const after = since === undefined ? -Infinity : Date.parse(since);
  if (Number.isNaN(after)) throw new Error(`--since is not a time: ${since}`);
  const statements: string[] = [];
  /** Card ids of Turso that D1 knows under another id. */
  const renamed = new Map<string, string>();
  /** The ids each table will hold in D1. */
  const ids = new Map<string, Set<unknown>>();
  for (const { table, from, to, isNew } of pairs) {
    if (table.name === "schema_migrations" || table.name === "material_words") continue;
    if (isNew) throw new Error(`D1 has no table ${table.name}`);
    const times = TIMES[table.name];
    if (!times || !table.key.length) throw new Error(`no merge rule for ${table.name}`);
    const time = (r: Cell[]) => Math.max(...times.map((c) => Date.parse(String(value(table, r, c) ?? "")) || 0));
    const same = SAME[table.name] ?? table.key;
    const have = new Map(to.map((r) => [keyOf(table, r, same), r]));
    const held = new Set<unknown>(table.columns.includes("id") ? to.map((r) => value(table, r, "id")) : []);
    ids.set(table.name, held);
    let added = 0, updated = 0, skipped = 0;
    const fresh: Cell[][] = [];
    for (let row of from) {
      const current = have.get(keyOf(table, row, same));
      if (table.name === "flashcard_cards" && current && value(table, current, "id") !== value(table, row, "id")) {
        renamed.set(String(value(table, row, "id")), String(value(table, current, "id")));
      }
      if (time(row) <= after) continue;
      let orphan = false;
      row = row.map((cell, i) => {
        const column = table.columns[i], parent = REFERENCES[table.name]?.[column];
        if (!parent || cell[0] === "null") return cell;
        const to: Cell = column === "card_id" && renamed.has(String(cell[1])) ? ["text", renamed.get(String(cell[1]))!] : cell;
        if (ids.get(parent)?.has(to[1])) return to;
        if (column === "session_id") return ["null", null];
        orphan = true;
        return to;
      });
      if (orphan) { skipped++; continue; }
      const existing = have.get(keyOf(table, row, same));
      if (!existing) {
        fresh.push(row);
        have.set(keyOf(table, row, same), row);
        if (table.columns.includes("id")) held.add(value(table, row, "id"));
        added++;
      } else if (time(row) > time(existing)) {
        const set = table.columns.map((c, i) => [c, row[i]] as const).filter(([c]) => c !== "id" && !same.includes(c));
        statements.push(`UPDATE "${table.name}" SET ${set.map(([c, cell]) => `"${c}" = ${literal(cell)}`).join(", ")} WHERE ${where(table, existing, same)}`);
        updated++;
      }
    }
    statements.push(...inserts(table, fresh));
    console.log(`  ${table.name.padEnd(24)} added ${added}, updated ${updated}${skipped ? `, left out ${skipped} (what they belong to is gone from D1)` : ""}`);
  }
  if (!statements.length) return console.log("✓ nothing to merge");
  await saveDump("before-merge");
  await runStatements(statements);
  console.log("✓ merged");
}

try {
  const pairs = await read();
  if (check) process.exitCode = compare(pairs) ? 0 : 1;
  else if (merge) await mergeRows(pairs);
  else {
    await copy(pairs);
    process.exitCode = compare(await read()) ? 0 : 1;
  }
} catch (e) {
  console.error(`✗ ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
} finally {
  client.close();
}
