/**
 * The private book: another Worker of the owner's, called through the optional service binding BOOK. This is the only
 * file that touches the binding. Null without it (and in `next dev`, where that Worker isn't there), and then the app
 * shows nothing of the book. The caller checks the login first.
 */
import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { Book } from "@/lib/bookTypes";

const TIMEOUT_MS = 5000;

function within<T>(call: PromiseLike<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Không có trả lời sau ${TIMEOUT_MS / 1000} giây`)), TIMEOUT_MS);
  });
  return Promise.race([call, late]).finally(() => clearTimeout(timer));
}

export function book(): Book | null {
  if (process.env.NODE_ENV === "development") return null;
  const binding = getCloudflareContext().env.BOOK;
  if (!binding) return null;
  return {
    word: (word) => within(binding.word(word)),
    meaning: (text) => within(binding.meaning(text)),
    scan: (id) => within(binding.scan(id)),
  };
}
