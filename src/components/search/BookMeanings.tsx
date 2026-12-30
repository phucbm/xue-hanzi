"use client";

/** The second group of search results: words by their Vietnamese meaning in the private book (owner only). */

import { AddToFlashcardsButton } from "@/components/word/AddToFlashcardsButton";
import type { MeaningRow } from "@/lib/bookView";
import type { WordEntry } from "@/core/types";

interface BookMeaningsProps {
  rows: MeaningRow[];
  error?: string;
  /** The results above: their words are not repeated. */
  listed: WordEntry[];
  onSelect: (word: string) => void;
}

export function BookMeanings({ rows, error, listed, onSelect }: BookMeaningsProps) {
  const above = new Set(listed.flatMap((r) => [r.simp, r.key ?? r.simp]));
  const rest = rows.filter((r) => !above.has(r.word));
  if (!rest.length && !error) return null;
  return (
    <section>
      <h3 className="px-4 pt-4 pb-1 text-xs text-muted-foreground uppercase tracking-widest">Theo nghĩa tiếng Việt</h3>
      {error && <p className="px-4 py-2 text-xs text-muted-foreground">{error}</p>}
      <ul>
        {rest.map((r) => (
          <li key={r.word} className="flex items-center gap-1 pr-2">
            <button
              onClick={() => onSelect(r.word)}
              className="flex-1 min-w-0 flex items-center gap-3 px-4 py-2.5 hover:bg-muted/50 transition-colors text-left rounded-md"
            >
              <span className="font-chinese text-2xl min-w-10 text-center leading-none shrink-0">{r.word}</span>
              <span className="flex flex-col min-w-0">
                <span className="text-sm font-medium">{r.pinyin}</span>
                <span className="text-xs text-muted-foreground truncate">{r.vi}</span>
              </span>
            </button>
            <AddToFlashcardsButton simp={r.word} />
          </li>
        ))}
      </ul>
    </section>
  );
}
