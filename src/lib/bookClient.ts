/** The browser's side of /api/book/*. */

/** The answer, or null when there is nothing to show (not logged in, or no book here). Throws with the full message. */
export async function askBook<T>(route: "word" | "meaning", q: string, signal?: AbortSignal): Promise<T | null> {
  const res = await fetch(`/api/book/${route}?q=${encodeURIComponent(q)}`, { signal, cache: "no-store" });
  if (res.status === 401 || res.status === 503) return null;
  if (!res.ok) {
    const body = await res.text();
    let message = body || res.statusText;
    try {
      message = JSON.parse(body).error ?? message;
    } catch {
      // not JSON: the body is the message
    }
    throw new Error(`Lỗi ${res.status}: ${message}`);
  }
  return res.json() as Promise<T>;
}
