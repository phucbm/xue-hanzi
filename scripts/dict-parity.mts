/**
 * dict-parity.mts — the D1 dictionary against the browser dictionary it replaced (read from git, run here on the
 * same data/dictionary.json): searches, word pages, compounds, list lookups and HSK levels. Any difference fails.
 *
 *   npx tsx scripts/dict-parity.mts           the database on Cloudflare (needs Cloudflare credentials)
 *   npx tsx scripts/dict-parity.mts --local   the local one
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { getPlatformProxy } from "wrangler";
import * as serverModule from "../src/core/server-dictionary";
import type { DictDb } from "../src/core/server-dictionary";
import type { WordEntry } from "../src/core/types";

// The .ts module is CommonJS to tsx, so its exports may sit under `default`.
const { hskLevels, listEntries, searchEntries, wordEntries } =
  (serverModule as { default?: typeof serverModule }).default ?? serverModule;

/** The last commit with the dictionary in the browser. */
const BEFORE = "89d3e23";

const root = path.join(import.meta.dirname, "..");
const local = process.argv.includes("--local");
// D1 is one thread per database: full scans from many clients at once are refused as overload.
const PARALLEL = local ? 6 : 2;
const tmp = mkdtempSync(path.join(tmpdir(), "dict-parity-"));

// ── The old code, as it was ──────────────────────────────────────────────────
for (const [from, to] of [
  ["src/core/client-dictionary.ts", "client-dictionary.ts"],
  ["src/core/segmenter.ts", "segmenter.ts"],
  ["src/core/types.ts", "types.ts"],
  ["src/app/actions.ts", "actions.ts"],
]) {
  const source = execFileSync("git", ["show", `${BEFORE}:${from}`], { cwd: root, encoding: "utf-8" });
  writeFileSync(path.join(tmp, to), source.replace(/@\/core\//g, "./"));
}
writeFileSync(path.join(tmp, "package.json"), '{"type":"module"}');

const file = readFileSync(path.join(root, "data/dictionary.json"), "utf-8");
const realFetch = globalThis.fetch;
globalThis.fetch = ((input: Parameters<typeof fetch>[0], init?: RequestInit) =>
  input === "/data/dictionary.json" ? Promise.resolve(new Response(file)) : realFetch(input, init)) as typeof fetch;

const oldActions = await import(pathToFileURL(path.join(tmp, "actions.ts")).href);
const oldDict = await import(pathToFileURL(path.join(tmp, "client-dictionary.ts")).href);

// ── The database ─────────────────────────────────────────────────────────────
const config = path.join(tmp, "wrangler.json");
const app = readFileSync(path.join(root, "wrangler.jsonc"), "utf-8");
const id = /"database_id": "([^"]+)"/.exec(app)![1];
writeFileSync(config, JSON.stringify({
  name: "dict-parity",
  compatibility_date: "2026-12-01",
  d1_databases: [{ binding: "DICT", database_name: "hieuchuhan", database_id: id, remote: !local }],
}));
const proxy = await getPlatformProxy<{ DICT: DictDb }>({
  configPath: config,
  envFiles: [],
  remoteBindings: !local,
  persist: { path: path.join(root, ".wrangler/state/v3") },
});
const remote = proxy.env.DICT;
let overloads = 0;
/** A refused query (overload) is asked again; anything else fails the run. */
const db: DictDb = {
  prepare: (sql) => ({
    bind: (...values) => ({
      async all<T>() {
        for (let attempt = 1; ; attempt++) {
          try {
            return await remote.prepare(sql).bind(...values).all<T>();
          } catch (e) {
            if (attempt === 6 || !/overloaded/i.test(String(e))) throw e;
            overloads++;
            await new Promise((r) => setTimeout(r, attempt * 2000));
          }
        }
      },
    }),
  }),
};

// ── Samples (seeded, the same on every run) ──────────────────────────────────
interface Entry { s: string; t: string; p: string; pt: string; sp: string; sv: string; en: string[]; key?: string }
const entries: Entry[] = JSON.parse(file);
let seed = 20261230;
const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
const pick = <T,>(list: T[]) => list[Math.floor(random() * list.length)];
const take = (n: number, make: () => string) => {
  const out = new Set<string>();
  while (out.size < n) {
    const v = make().trim();
    if (v) out.add(v);
  }
  return [...out];
};

const keys = entries.map((e) => e.key ?? e.s);
const seen = new Set<string>();
const repeated = keys.filter((k) => seen.has(k) || !seen.add(k));
const own = entries.filter((e) => e.key);
const placeholders = entries.filter((e) => e.p === "xx").map((e) => e.s);
const long = keys.filter((k) => [...k].length > 1);
const chars = keys.filter((k) => [...k].length === 1);
const part = (v: string) => [...v].slice(0, 1 + Math.floor(random() * 3)).join("");

const fields: (() => string)[] = [
  () => pick(chars), () => pick(long), () => pick(entries).t, () => pick(entries).sp, () => pick(entries).pt,
  () => pick(entries).p, () => pick(entries).sv, () => part(pick(entries).sp), () => part(pick(entries).sv),
  () => pick(entries).sp.toUpperCase(), () => pick(own).key!, () => pick(entries).en[0]?.split(" ")[0] ?? "",
];
let turn = 0;
const searches = [
  ...new Set(["学", "xue", "xue2", "học", "de", "a", "shi", "中国", "殺", "3C", "%", "zzzzqq", "love",
    ...take(300, () => fields[turn++ % fields.length]())]),
].slice(0, 300);
const pages = [
  ...new Set([...take(20, () => pick(repeated)), ...take(20, () => pick(own).key!), ...take(10, () => pick(placeholders)),
    ...take(10, () => pick(chars) + "qq"), "zzzzqq", "xuexi", ...take(300, () => pick(keys))]),
].slice(0, 300);
const compounds = take(100, () => (random() < 0.6 ? pick(long) : pick(chars) + pick(chars) + (random() < 0.3 ? pick(chars) : "")));

// ── Compare ──────────────────────────────────────────────────────────────────
const bare = (list: WordEntry[]) =>
  list.map((e) => ({
    ...e,
    etymology: e.etymology && { ...e.etymology, components: e.etymology.components.map((c) => ({ ...c, entry: undefined })) },
    relatedWords: e.relatedWords.map((w) => ({ ...w, entry: undefined })),
  }));

const started = Date.now();
let failed = 0;

async function check(name: string, inputs: string[], run: (input: string) => Promise<[unknown, unknown]>) {
  const different: string[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: PARALLEL }, async () => {
      while (next < inputs.length) {
        const input = inputs[next++];
        const [before, after] = await run(input);
        if (JSON.stringify(before) !== JSON.stringify(after)) different.push(input);
      }
    })
  );
  failed += different.length;
  console.log(`${name}: ${inputs.length} checked, ${different.length} different ${different.slice(0, 20).join(" | ")}`);
}

try {
  await check("searches", searches, async (q) => [bare(await oldActions.searchWords(q)), await searchEntries(db, q)]);
  await check("word pages", pages, async (q) => [await oldActions.getWordEntries(q), await wordEntries(db, q)]);
  await check("compounds", compounds, async (q) => [await oldActions.getWordEntries(q), await wordEntries(db, q)]);

  const listed = [...pages, ...compounds].slice(0, 400);
  const list = await listEntries(db, listed);
  await check("list lookups", listed, async (w) => {
    const before = await oldDict.getWordDetail(w);
    return [before ? bare([before])[0] : null, list[w] ?? null];
  });

  // Every word the package knows: the level the flashcard decks used to read from it.
  const lexicon = createRequire(import.meta.url)("chinese-lexicon");
  const words = [...new Set([...Object.keys(lexicon.simpDict), ...Object.keys(lexicon.tradDict), ...own.map((e) => e.key!)])];
  const chunks = Array.from({ length: Math.ceil(words.length / 2000) }, (_, i) => String(i));
  let wrong = 0;
  await check("HSK level batches", chunks, async (i) => {
    const batch = words.slice(Number(i) * 2000, (Number(i) + 1) * 2000);
    const levels = await hskLevels(db, batch);
    const before = batch.map((w) => lexicon.getEntries(w)[0]?.statistics?.hskLevel || null);
    const after = batch.map((w) => levels.get(w) ?? null);
    wrong += before.filter((v, n) => v !== after[n]).length;
    return [before, after];
  });
  console.log(`HSK levels: ${words.length} words checked, ${wrong} different`);
  if (overloads) console.log(`${overloads} queries repeated after a D1 overload answer`);
} finally {
  await proxy.dispose();
  rmSync(tmp, { recursive: true, force: true });
}

console.log(`${failed ? "FAILED" : "OK"} in ${Math.round((Date.now() - started) / 1000)} s (${local ? "local" : "Cloudflare"} D1)`);
process.exitCode = failed ? 1 : 0;
