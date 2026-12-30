import { searchEntries } from "@/core/server-dictionary";
import { dictDb } from "@/lib/dictDb";
import { CACHED, cut, dictRoute } from "@/lib/dictRoute";

export const dynamic = "force-dynamic";

/** GET ?q= → the top 20 results, without nested entries. */
export function GET(req: Request) {
  return dictRoute(req, async () => {
    const q = cut(new URL(req.url).searchParams.get("q")?.trim() ?? "");
    return Response.json(await searchEntries(dictDb(), q), { headers: CACHED });
  });
}
