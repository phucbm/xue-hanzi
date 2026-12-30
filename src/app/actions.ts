/**
 * actions.ts — Dictionary lookup functions
 *
 * Runs in the browser and asks the dictionary routes (src/app/api/dict/), which search the D1 database. Plain
 * fetches, not server actions: the browser runs server actions one at a time.
 * A failed request throws with the full message; the caller shows it.
 */

import type { WordEntry, WordSummary } from "@/core/types";

/** The list route's size limit. */
const LIST_SIZE = 500;

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    const body = await res.text();
    let message = body || res.statusText;
    try {
      message = JSON.parse(body).error ?? message;
    } catch {
      // not JSON: the body is the message
    }
    throw new Error(`Lỗi ${res.status}: ${message}`);
  }
  return res.json() as Promise<T>;
}

/**
 * Convert a full WordEntry to a lightweight WordSummary for dropdowns/lists.
 */
function toWordSummary(entry: WordEntry): WordSummary {
  return {
    simp: entry.simp,
    trad: entry.trad,
    pinyin: entry.pinyin,
    vi: entry.definitionVi,
    en: entry.definitionsEn[0] ?? "",
  };
}

/**
 * Get auto-suggest results while the user is typing (top 10).
 */
export async function suggestWords(query: string): Promise<WordSummary[]> {
  return (await searchWords(query)).slice(0, 10).map(toWordSummary);
}

/**
 * Get a results list when the user submits a search (top 20).
 */
export async function searchWords(query: string): Promise<WordEntry[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  return getJson<WordEntry[]>(`/api/dict/search?q=${encodeURIComponent(trimmed)}`);
}

/**
 * Get full WordEntry array for a selected word to render CharCard / TabView.
 * For compound words: returns [fullWordEntry, char1Entry, char2Entry, ...].
 * For single chars/pinyin: returns [singleEntry].
 */
export async function getWordEntries(input: string): Promise<WordEntry[]> {
  const trimmed = input.trim();
  if (!trimmed) return [];
  return getJson<WordEntry[]>(`/api/dict/word?q=${encodeURIComponent(trimmed)}`);
}

/**
 * Exact entries for a list of words, without nested entries. Words the dictionary doesn't hold are left out.
 */
export async function getListEntries(words: string[]): Promise<Map<string, WordEntry>> {
  const unique = [...new Set(words)];
  const entries = new Map<string, WordEntry>();
  for (let i = 0; i < unique.length; i += LIST_SIZE) {
    const found = await getJson<Record<string, WordEntry>>("/api/dict/words", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ words: unique.slice(i, i + LIST_SIZE) }),
    });
    for (const [word, entry] of Object.entries(found)) entries.set(word, entry);
  }
  return entries;
}

/**
 * The entry to show for each word of a deck list: the exact one, else what its word page opens with.
 */
export async function getRowEntries(words: string[]): Promise<Map<string, WordEntry>> {
  const entries = await getListEntries(words);
  await Promise.all(
    words
      .filter((word) => !entries.has(word))
      .map(async (word) => {
        const [first] = await getWordEntries(word);
        if (first) entries.set(word, first);
      })
  );
  return entries;
}
