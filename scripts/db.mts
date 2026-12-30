/**
 * db.mts — the app's D1 database, by hand (never on a cold start).
 *
 *   npm run db:migrate             apply db/migrations/NNN-name.sql not yet in schema_migrations, in order;
 *                                  a full dump is saved first (db/dumps/, git-ignored) and the Time Travel bookmark
 *                                  printed
 *   npm run db:migrate -- --dry    list the pending migrations, change nothing
 *   npm run db:dump                a full dump only
 *
 * Add `-- --local` for the local database. The one on Cloudflare needs Cloudflare credentials. A migration runs in one
 * file (a transaction) with its schema_migrations row, so it is applied whole or not at all. Restore a dump into an
 * empty database with `npx wrangler d1 execute hieuchuhan-app --remote --file db/dumps/<file>.sql`.
 *
 * Tables the app does not own are left alone: `material_words` belongs to the study repo
 * (phucbm/ou-chinese-language, `pnpm db:material`).
 */
import fs from "node:fs";
import path from "node:path";
import { bookmark, cells, inserts, queries, query, runStatements, schema, target } from "./d1.mts";

const ROOT = path.resolve(import.meta.dirname, "..");
const MIGRATIONS = path.join(ROOT, "db/migrations");
const DUMPS = path.join(ROOT, "db/dumps");

/** Every table's schema and rows as SQL, to db/dumps/<time>-<label>.sql (mode 600). Returns the file and row counts. */
export async function dump(label: string): Promise<{ file: string; rows: Record<string, number> }> {
  fs.mkdirSync(DUMPS, { recursive: true });
  const file = path.join(DUMPS, `${new Date().toISOString().replace(/[:.]/g, "-")}-d1${target === "--local" ? "-local" : ""}-${label}.sql`);
  const { tables, others } = await schema(query, queries);
  const out = ["PRAGMA defer_foreign_keys = true"];
  const rows: Record<string, number> = {};
  for (const t of tables) {
    const data = await cells(query, t);
    rows[t.name] = data.length;
    out.push(t.sql, ...inserts(t, data));
  }
  out.push(...others);
  fs.writeFileSync(file, `${out.join(";\n")};\n`, { mode: 0o600 });
  return { file: path.relative(ROOT, file), rows };
}

export async function saveDump(label: string): Promise<void> {
  const mark = await bookmark();
  if (mark) console.log(`  Time Travel bookmark ${mark}`);
  const d = await dump(label);
  console.log(`  dump ${d.file} (${Object.values(d.rows).reduce((a, b) => a + b, 0)} rows in ${Object.keys(d.rows).length} tables)`);
}

/** A migration file as statements: split on `;` at a line's end, comments dropped. */
export function statements(sql: string): string[] {
  return sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n").split(/;\s*$/m).map((s) => s.trim()).filter(Boolean);
}

async function migrate(dry: boolean) {
  const table = "CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)";
  const exists = (await query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'")).length > 0;
  const applied = new Set(exists ? (await query("SELECT version FROM schema_migrations")).map((r) => r.version as string) : []);
  const files = fs.readdirSync(MIGRATIONS).filter((f) => /^\d{3}-[a-z0-9-]+\.sql$/.test(f)).sort();
  const pending = files.filter((f) => !applied.has(f.slice(0, 3)));
  if (!pending.length) return console.log(`✓ up to date (${applied.size} applied)`);
  for (const f of pending) console.log(`${dry ? "pending" : "apply"}  ${f}`);
  if (dry) return;
  if (!exists) await runStatements([table]);
  for (const f of pending) {
    await saveDump(`before-${f.slice(0, -4)}`);
    const stmts = statements(fs.readFileSync(path.join(MIGRATIONS, f), "utf8"));
    await runStatements([...stmts, `INSERT INTO schema_migrations (version, name, applied_at) VALUES ('${f.slice(0, 3)}', '${f.slice(4, -4)}', '${new Date().toISOString()}')`]);
    console.log(`✓ ${f} (${stmts.length} statements)`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [cmd, ...flags] = process.argv.slice(2);
  try {
    if (cmd === "dump") {
      const d = await dump("manual");
      console.log(`✓ ${d.file}`);
      for (const [t, n] of Object.entries(d.rows)) console.log(`  ${t.padEnd(24)} ${n}`);
    } else if (cmd === "migrate") await migrate(flags.includes("--dry"));
    else { console.log("tsx scripts/db.mts dump | migrate [--dry]  [--local]"); process.exitCode = 2; }
  } catch (e) {
    console.error(`✗ ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
  }
}
