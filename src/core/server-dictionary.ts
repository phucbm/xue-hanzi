/**
 * server-dictionary.ts — the dictionary, read from the D1 table `words` (scripts/dict-load.mts).
 *
 * Search mirrors chinese-lexicon: substring match on simp, trad and the pinyin forms, ranked by boost × relevance.
 * Every function takes the database, so scripts can run the same code outside a Worker.
 */

import { isCompound, segmentWord } from "./segmenter";
import type { Etymology, EtymologyComponent, WordEntry } from "./types";

/** The part of a D1 database this module uses. */
export interface DictDb {
  prepare(sql: string): {
    bind(...values: unknown[]): { all<T = Record<string, unknown>>(): Promise<{ results: T[] }> };
  };
}

// Compact entry shape of data/dictionary.json, stored per row in `words.json`.
interface DictEntry {
  s: string;     // simp
  t: string;     // trad
  p: string;     // pinyin (tone marks)
  pt: string;    // pinyinTones
  sp: string;    // searchablePinyin
  b: number;     // boost
  vi: string;    // Vietnamese definition
  sv: string;    // Sino-Vietnamese reading
  en: string[];  // English definitions
  hsk?: number;
  mwr?: number;
  bwr?: number;
  tw?: Array<{ word: string; trad: string; gloss: string }>;
  key?: string;
  etym?: {
    notes: string;
    components: Array<{ char: string; type: string; def: string; p: string; sv: string }>;
  };
}

/** An entry found by its key, with the Sino-Vietnamese reading of its traditional form. */
interface Found {
  entry: DictEntry;
  tradSv: string;
}

const isPlaceholder = (e: DictEntry) => e.p === "xx";

/** Exact lookups for many keys in one query. A repeated key gives its last entry (`main`). */
async function findMany(db: DictDb, keys: string[]): Promise<Map<string, Found>> {
  const found = new Map<string, Found>();
  if (keys.length === 0) return found;
  const { results } = await db
    .prepare(
      `SELECT w.k, w.json, (SELECT x.sv FROM words x WHERE x.k = w.t AND x.main = 1) AS trad_sv
       FROM json_each(?1) j CROSS JOIN words w ON w.k = j.value AND w.main = 1`
    )
    .bind(JSON.stringify([...new Set(keys)]))
    .all<{ k: string; json: string; trad_sv: string | null }>();
  for (const row of results) found.set(row.k, { entry: JSON.parse(row.json), tradSv: row.trad_sv ?? "" });
  return found;
}

async function search(db: DictDb, query: string, limit: number): Promise<DictEntry[]> {
  const { results } = await db
    .prepare(
      `SELECT json FROM (SELECT id, b, k, json,
         (1 + coalesce((SELECT sum(1.0/(key+1)) FROM json_each(en_l) WHERE instr(value, ?1)), 0)
            + CASE WHEN ?1 IN (k, s, t, sp, pt) THEN 10 ELSE 0 END) r
         FROM words WHERE p <> 'xx' AND (instr(k,?1) OR instr(s,?1) OR instr(t,?1) OR instr(sp,?1)
           OR instr(pt,?1) OR instr(pl,?1) OR instr(sv,?1)))
       ORDER BY b*r + CASE WHEN k=?1 THEN 10000 ELSE 0 END DESC, id LIMIT ?2`
    )
    .bind(query.trim().toLowerCase(), limit)
    .all<{ json: string }>();
  return results.map((row) => JSON.parse(row.json));
}

function toWordEntry(e: DictEntry, found: Map<string, Found>, nested: boolean, depth = 0): WordEntry {
  const child = (key: string) => {
    const hit = nested && depth < 1 ? found.get(key) : undefined;
    return hit ? toWordEntry(hit.entry, found, nested, depth + 1) : undefined;
  };

  let etymology: Etymology | undefined;
  if (e.etym) {
    const components: EtymologyComponent[] = e.etym.components.map((c) => ({
      char: c.char,
      type: c.type === "meaning" ? "meaning" : c.type === "sound" ? "sound" : "unknown",
      definition: c.def,
      pinyin: c.p,
      sinoVietnamese: c.sv,
      entry: child(c.char),
    }));
    etymology = { notes: e.etym.notes, components };
  }

  const chars = [...e.s];
  const inferredSinoVietnamese =
    depth === 0 && chars.length > 1
      ? chars
          .map((c) => {
            const hit = found.get(c);
            const sv = hit?.entry.sv || (hit?.entry.t && hit.entry.t !== c ? hit.tradSv : "");
            return sv || `[${c}]`;
          })
          .join(" ")
      : "";

  return {
    simp: e.s,
    trad: e.t,
    key: e.key,
    pinyin: e.p,
    pinyinTones: e.pt,
    sinoVietnamese: e.sv,
    inferredSinoVietnamese,
    definitionsEn: e.en,
    definitionVi: e.vi,
    etymology,
    statistics: { hskLevel: e.hsk, movieWordRank: e.mwr, bookWordRank: e.bwr },
    relatedWords: (e.tw ?? []).map((w) => ({ word: w.word, trad: w.trad, gloss: w.gloss, entry: child(w.word) })),
  };
}

/** Builds the full entries, fetching every key they need (characters, components, related words) in one query. */
async function toWordEntries(db: DictDb, entries: DictEntry[], nested: boolean): Promise<WordEntry[]> {
  const keys: string[] = [];
  for (const e of entries) {
    const chars = [...e.s];
    if (chars.length > 1) keys.push(...chars);
    if (!nested) continue;
    keys.push(...(e.etym?.components.map((c) => c.char) ?? []), ...(e.tw?.map((w) => w.word) ?? []));
  }
  const found = await findMany(db, keys);
  return entries.map((e) => toWordEntry(e, found, nested));
}

/** The results of a submitted search: the top 20, without nested entries. */
export async function searchEntries(db: DictDb, query: string): Promise<WordEntry[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  return toWordEntries(db, await search(db, trimmed, 20), false);
}

/**
 * The entries of a word page. A compound gives [fullWordEntry, char1Entry, …], anything else one entry; a word the
 * dictionary doesn't hold gives the first search result.
 */
export async function wordEntries(db: DictDb, input: string): Promise<WordEntry[]> {
  const trimmed = input.trim();
  if (!trimmed) return [];

  const segments = isCompound(trimmed) ? [...new Set(segmentWord(trimmed))] : [trimmed];
  const exact = await findMany(db, segments.map((s) => s.trim()));
  const picked = await Promise.all(
    segments.map(async (segment) => {
      const hit = exact.get(segment.trim());
      if (hit && !isPlaceholder(hit.entry)) return hit.entry;
      return (await search(db, segment, 1))[0];
    })
  );
  return toWordEntries(db, picked.filter((e): e is DictEntry => !!e), true);
}

/** Exact lookups for lists, without nested entries. Words the dictionary doesn't hold are left out. */
export async function listEntries(db: DictDb, words: string[]): Promise<Record<string, WordEntry>> {
  const found = await findMany(db, words.map((w) => w.trim()));
  const hits = words
    .map((word) => ({ word, hit: found.get(word.trim()) }))
    .filter((x): x is { word: string; hit: Found } => !!x.hit && !isPlaceholder(x.hit.entry));
  const entries = await toWordEntries(db, hits.map((x) => x.hit.entry), false);
  return Object.fromEntries(hits.map((x, i) => [x.word, entries[i]]));
}

/**
 * HSK level per word, as chinese-lexicon's getEntries(word)[0] gave it: the highest-boosted entry written that way in
 * simplified characters, else in traditional ones. Entries with their own `key` are not from that package.
 */
export async function hskLevels(db: DictDb, words: string[]): Promise<Map<string, number>> {
  if (words.length === 0) return new Map();
  const first = (column: "s" | "t", value: string) =>
    `(SELECT ${value} FROM words WHERE ${column} = j.value AND json_extract(json,'$.key') IS NULL ORDER BY b DESC, id LIMIT 1)`;
  const { results } = await db
    .prepare(
      `SELECT j.value AS word,
         CASE WHEN ${first("s", "1")} THEN ${first("s", "json_extract(json,'$.hsk')")}
              ELSE ${first("t", "json_extract(json,'$.hsk')")} END AS level
       FROM json_each(?1) j`
    )
    .bind(JSON.stringify([...new Set(words)]))
    .all<{ word: string; level: number | null }>();
  return new Map(results.filter((r) => r.level).map((r) => [r.word, r.level as number]));
}
