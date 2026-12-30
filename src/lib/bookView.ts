/** Plain shaping of the private book's answers for the screen. No React. */
import type { BookEntry, BookExample, BookMeaning, BookSense, BookWord } from "@/lib/bookTypes";

export const entriesOf = (data: BookWord | null): BookEntry[] => data?.results.flatMap((r) => r.entries) ?? [];

/** A sense's examples, each with its Vietnamese where there is one. */
export const examplesOf = (sense: BookSense): BookExample[] =>
  (sense.examples ?? []).map((zh, i) => ({ zh, vi: sense.examples_vi?.[i] ?? undefined }));

export interface MeaningRow {
  word: string;
  pinyin: string;
  vi: string;
}

export const NO_ROWS: { rows: MeaningRow[]; pending: boolean } = { rows: [], pending: false };

/** One row a word: the headword, its pinyin and the Vietnamese that matched. */
export function meaningRows(answer: BookMeaning | null): MeaningRow[] {
  const rows = new Map<string, MeaningRow>();
  for (const r of answer?.results ?? []) {
    const vi = r.senses.flatMap((s) => (s.vi ? [s.vi] : (s.vi_parts ?? []).map((p) => p.vi))).join("; ");
    const row = rows.get(r.word);
    if (row) row.vi = [row.vi, vi].filter(Boolean).join("; ");
    else rows.set(r.word, { word: r.word, pinyin: r.pinyin ?? "", vi });
  }
  return [...rows.values()];
}
