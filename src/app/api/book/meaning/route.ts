import { bookRoute, vietnameseText } from "@/lib/bookRoute";

export const dynamic = "force-dynamic";

/** GET ?q= → words by their Vietnamese meaning in the private book. Owner only. */
export function GET(req: Request) {
  return bookRoute(req, "q", vietnameseText, async (book, text) => Response.json(await book.meaning(text)));
}
