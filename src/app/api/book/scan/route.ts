import { bookRoute, entryId } from "@/lib/bookRoute";

export const dynamic = "force-dynamic";

/** GET ?id= → a redirect to the picture of the printed entry (a link good for 10 minutes). Owner only. */
export function GET(req: Request) {
  return bookRoute(req, "id", entryId, async (book, id) => {
    const { picture } = await book.scan(id);
    return new Response(null, { status: 302, headers: { Location: picture, "Referrer-Policy": "no-referrer" } });
  });
}
