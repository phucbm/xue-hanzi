/**
 * dict-load.mts — loads data/dictionary.json into the D1 database `hieuchuhan` (binding DICT).
 *
 *   npm run dict:load              the database on Cloudflare (needs Cloudflare credentials)
 *   npm run dict:load -- --local   the local one that `next dev` uses (.wrangler/)
 *
 * Builds `words_new`, compares its counts with the file, then renames it to `words`. The file's SHA-256 is kept in
 * `dict_meta`: an unchanged file is skipped.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/** D1 refuses a statement over 100,000 bytes. */
const MAX_STATEMENT = 90_000;
const DB = "hieuchuhan";
const target = process.argv.includes("--local") ? "--local" : "--remote";
const file = path.join(import.meta.dirname, "../data/dictionary.json");

interface Entry { s: string; t: string; p: string; pt: string; sp: string; b: number; sv: string; en: string[]; key?: string }

const raw = readFileSync(file);
const sha = createHash("sha256").update(raw).digest("hex");
const entries: Entry[] = JSON.parse(raw.toString("utf-8"));
const tmp = mkdtempSync(path.join(tmpdir(), "dict-load-"));

function wrangler(args: string[]): string {
  return execFileSync("npx", ["wrangler", "d1", "execute", DB, target, "--yes", ...args], {
    encoding: "utf-8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
    timeout: 600_000,
  });
}

function query(sql: string): Record<string, unknown>[] {
  const out = wrangler(["--json", "--command", sql]);
  return JSON.parse(out.slice(out.indexOf("[")))[0].results;
}

function run(name: string, statements: string[]): void {
  const f = path.join(tmp, name);
  writeFileSync(f, `${statements.join(";\n")};\n`);
  wrangler(["--file", f]);
}

const text = (v: string) => `'${v.replace(/'/g, "''")}'`;

try {
  const hasMeta = query("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('words', 'dict_meta')").length === 2;
  const loaded = hasMeta ? query("SELECT value FROM dict_meta WHERE key = 'sha256'")[0]?.value : undefined;
  if (loaded === sha) {
    console.log(`dictionary unchanged (${sha.slice(0, 12)}), nothing to load`);
  } else {
    // A repeated key: the last entry wins, as in a Map built from the file.
    const last = new Map(entries.map((e, i) => [e.key ?? e.s, i]));
    const rows = entries.map((e, i) => {
      const k = e.key ?? e.s;
      return `(${[i, text(k), text(e.s), text(e.t), text(e.p), text(e.pt), text(e.sp), e.b, text(e.sv),
        text(e.p.toLowerCase()), text(JSON.stringify(e.en.map((d) => d.toLowerCase()))),
        last.get(k) === i ? 1 : 0, text(JSON.stringify(e))].join(",")})`;
    });

    const head = "INSERT INTO words_new (id,k,s,t,p,pt,sp,b,sv,pl,en_l,main,json) VALUES ";
    const inserts: string[] = [];
    let batch: string[] = [];
    let size = head.length;
    for (const row of rows) {
      const n = Buffer.byteLength(row) + 1;
      if (batch.length && size + n > MAX_STATEMENT) {
        inserts.push(head + batch.join(","));
        batch = [];
        size = head.length;
      }
      batch.push(row);
      size += n;
    }
    if (batch.length) inserts.push(head + batch.join(","));

    // Index names stay with a renamed table, so each load needs its own.
    const tag = Date.now().toString(36);
    console.log(`loading ${entries.length} entries (${inserts.length} statements, ${target.slice(2)})`);
    run("load.sql", [
      "DROP TABLE IF EXISTS words_new",
      `CREATE TABLE words_new (id INTEGER PRIMARY KEY, k TEXT NOT NULL, s TEXT NOT NULL, t TEXT NOT NULL,
        p TEXT NOT NULL, pt TEXT NOT NULL, sp TEXT NOT NULL, b REAL NOT NULL, sv TEXT NOT NULL,
        pl TEXT NOT NULL, en_l TEXT NOT NULL, main INTEGER NOT NULL, json TEXT NOT NULL)`,
      ...inserts,
      `CREATE INDEX words_k_${tag} ON words_new (k)`,
      `CREATE INDEX words_s_${tag} ON words_new (s)`,
      `CREATE INDEX words_t_${tag} ON words_new (t)`,
    ]);

    const got = query("SELECT count(*) AS n, count(DISTINCT k) AS keys, sum(main) AS main FROM words_new")[0];
    const want = { n: entries.length, keys: last.size, main: last.size };
    for (const key of ["n", "keys", "main"] as const) {
      if (got[key] !== want[key]) throw new Error(`count ${key}: database ${got[key]}, file ${want[key]}`);
    }

    run("swap.sql", [
      "DROP TABLE IF EXISTS words",
      "ALTER TABLE words_new RENAME TO words",
      "CREATE TABLE IF NOT EXISTS dict_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
      `INSERT OR REPLACE INTO dict_meta (key, value) VALUES ('sha256', '${sha}')`,
    ]);
    console.log(`loaded ${want.n} entries, ${want.keys} keys (${sha.slice(0, 12)})`);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
