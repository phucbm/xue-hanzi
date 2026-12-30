"use client";

/**
 * BookEntry — the private book's entry for a word, with our Vietnamese, for the logged-in owner. It asks for itself and
 * keeps the answer here: it never joins WordEntry, so it can't reach the AI prompt, the raw-data dialog or a cache.
 * For anyone else, or for a word the book lacks, it renders nothing.
 */

import { useEffect, useState, useSyncExternalStore } from "react";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { askBook } from "@/lib/bookClient";
import type { BookEntry as Entry, BookExample, BookWord } from "@/lib/bookTypes";
import { entriesOf, examplesOf } from "@/lib/bookView";
import { isLoggedIn, onLoginChange } from "@/lib/passphrase";

const SHOWN_EXAMPLES = 3;

type State = { simp: string; data?: BookWord | null; error?: string };

export function BookEntry({ simp }: { simp: string }) {
  const loggedIn = useSyncExternalStore(onLoginChange, isLoggedIn, () => false);
  const [state, setState] = useState<State>({ simp: "" });

  useEffect(() => {
    if (!loggedIn) return;
    const stop = new AbortController();
    setState({ simp });
    askBook<BookWord>("word", simp, stop.signal)
      .then((data) => setState({ simp, data }))
      .catch((e) => {
        if (!stop.signal.aborted) setState({ simp, error: e instanceof Error ? e.message : String(e) });
      });
    return () => stop.abort();
  }, [simp, loggedIn]);

  if (!loggedIn) return null;
  if (state.simp !== simp) return null;
  if (state.error) return <p className="text-xs text-muted-foreground">{state.error}</p>;
  if (state.data === undefined) return <Skeleton className="h-24 w-full" />;
  return <BookView data={state.data} />;
}

export function BookView({ data }: { data: BookWord | null }) {
  const entries = entriesOf(data);
  if (!data || !entries.length) return null;
  return (
    <section className="flex flex-col gap-4 rounded-lg border p-3 sm:p-4">
      {entries.map((entry) => (
        <BookArticle key={entry.id} entry={entry} />
      ))}
      <footer className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground border-t pt-2">
        <span>{data.source}</span>
        {data.vi_source && <span>Bản dịch tiếng Việt do Claude làm, chưa có người kiểm tra</span>}
        {entries.map((entry) => (
          <a
            key={entry.id}
            href={`/api/book/scan?id=${encodeURIComponent(entry.id)}`}
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-2 hover:text-foreground"
          >
            Xem trang in{entries.length > 1 && ` (${entry.word}${entry.homograph ?? ""}, tr. ${entry.page})`}
          </a>
        ))}
      </footer>
    </section>
  );
}

function BookArticle({ entry }: { entry: Entry }) {
  return (
    <article className="flex flex-col gap-2">
      <header className="flex flex-wrap items-baseline gap-x-2">
        <span className="font-chinese text-lg">
          {entry.word}
          {entry.homograph && <sup className="text-xs">{entry.homograph}</sup>}
        </span>
        {entry.pinyin && <span className="text-sm text-muted-foreground">{entry.pinyin}</span>}
        <span className="text-xs text-muted-foreground">tr. {entry.page}</span>
      </header>
      <ol className="flex flex-col gap-3">
        {entry.senses.map((sense, i) => (
          <li key={i} className="flex gap-2 text-sm">
            {sense.n && <span className="text-muted-foreground shrink-0">{sense.n}.</span>}
            <div className="flex flex-col gap-1 min-w-0">
              <p className="font-chinese">
                {sense.pos && <Badge variant="secondary" className="mr-1">{sense.pos}</Badge>}
                {sense.register && <Badge variant="outline" className="mr-1">{sense.register}</Badge>}
                {sense.def}
              </p>
              {sense.vi && <p>{sense.vi}</p>}
              <Examples items={examplesOf(sense)} />
              {sense.vi_parts?.map((part, j) => (
                <div key={j} className="flex flex-col gap-1 pl-3 border-l">
                  <p>{part.vi}</p>
                  <Examples items={part.examples ?? []} />
                </div>
              ))}
              {sense.note && <p className="text-xs text-muted-foreground font-chinese">{sense.note}</p>}
            </div>
          </li>
        ))}
      </ol>
      {(entry.see_also || entry.note || entry.doubts || entry.examples_left_out) && (
        <div className="flex flex-col gap-0.5 text-xs text-muted-foreground">
          {entry.see_also && <p className="font-chinese">Xem thêm ở: {entry.see_also.join("; ")}</p>}
          {entry.note && <p className="font-chinese">{entry.note}</p>}
          {entry.doubts && <p>Chỗ còn nghi ngờ: {entry.doubts.join("; ")}</p>}
          {entry.examples_left_out && <p>Câu trả lời quá dài, một số ví dụ được lược bớt: xem trang in.</p>}
        </div>
      )}
    </article>
  );
}

function Examples({ items }: { items: BookExample[] }) {
  const [all, setAll] = useState(false);
  if (!items.length) return null;
  return (
    <ul className="flex flex-col gap-0.5 text-muted-foreground">
      {(all ? items : items.slice(0, SHOWN_EXAMPLES)).map((example, i) => (
        <li key={i}>
          <span className="font-chinese text-foreground/80">{example.zh}</span>
          {example.vi && <span className="ml-2">{example.vi}</span>}
        </li>
      ))}
      {!all && items.length > SHOWN_EXAMPLES && (
        <li>
          <button type="button" onClick={() => setAll(true)} className="text-xs underline underline-offset-2 hover:text-foreground">
            Xem thêm ({items.length - SHOWN_EXAMPLES})
          </button>
        </li>
      )}
    </ul>
  );
}
