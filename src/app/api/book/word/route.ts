import { bookRoute, chineseWord } from "@/lib/bookRoute";

export const dynamic = "force-dynamic";

/** GET ?q= → the private book's entries of one word. Owner only. */
export function GET(req: Request) {
  return bookRoute(req, "q", chineseWord, async (book, word) => Response.json(await book.word(word)));
}
