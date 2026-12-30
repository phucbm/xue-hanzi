import { getCloudflareContext } from "@opennextjs/cloudflare";
import { clientIp } from "@/lib/clientIp";

/** Longest query or word the dictionary routes read. */
const MAX_CHARS = 40;

export const cut = (value: string) => [...value].slice(0, MAX_CHARS).join("");

/** A day in the browser: the dictionary changes only with a deploy. */
export const CACHED = { "Cache-Control": "public, max-age=86400" };

/** Runs a dictionary request within the visitor's rate limit; an error comes back with its full message. */
export async function dictRoute(req: Request, handle: () => Promise<Response>): Promise<Response> {
  try {
    const limit = getCloudflareContext().env.DICT_LIMIT;
    if (limit && !(await limit.limit({ key: clientIp(req) })).success) {
      return Response.json({ error: "Tra cứu quá nhanh, vui lòng thử lại sau một phút." }, { status: 429 });
    }
    return await handle();
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
