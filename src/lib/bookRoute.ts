import { book } from "@/lib/book";
import type { Book } from "@/lib/bookTypes";
import { isAuthedRequest } from "@/lib/session";

/** Nothing of the book is kept by a browser or a cache on the way. */
const PRIVATE = { "Cache-Control": "private, no-store" };

const fail = (status: number, error: string) => Response.json({ error }, { status, headers: PRIVATE });

/**
 * A route of the private book, in this order: the owner's login (401), the binding (503), the input (400), then the
 * call. `input` returns null for a value the route refuses.
 */
export async function bookRoute(
  req: Request,
  param: string,
  input: (value: string) => string | null,
  call: (book: Book, value: string) => Promise<Response>,
): Promise<Response> {
  if (!isAuthedRequest(req)) return fail(401, "Unauthorized");
  try {
    const binding = book();
    if (!binding) return fail(503, "Unavailable");
    const value = input((new URL(req.url).searchParams.get(param) ?? "").trim());
    if (value === null) return fail(400, "Dữ liệu không hợp lệ.");
    const res = await call(binding, value);
    for (const [name, header] of Object.entries(PRIVATE)) res.headers.set(name, header);
    return res;
  } catch (e) {
    return fail(502, e instanceof Error ? e.message : String(e));
  }
}

const HAN = /\p{Script=Han}|〇/u;
const short = (value: string) => value !== "" && [...value].length <= 40;

export const chineseWord = (value: string) => (short(value) && HAN.test(value) ? value : null);
export const vietnameseText = (value: string) => (short(value) && !HAN.test(value) ? value : null);
export const entryId = (value: string) => (/^\d{4}-\d{2,3}$/.test(value) ? value : null);
