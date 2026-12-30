import { wordEntries } from "@/core/server-dictionary";
import { dictDb } from "@/lib/dictDb";
import { CACHED, cut, dictRoute } from "@/lib/dictRoute";

export const dynamic = "force-dynamic";

/** GET ?q= → the entries of a word page (a compound is split into its characters). */
export function GET(req: Request) {
  return dictRoute(req, async () => {
    const q = cut(new URL(req.url).searchParams.get("q")?.trim() ?? "");
    return Response.json(await wordEntries(dictDb(), q), { headers: CACHED });
  });
}
