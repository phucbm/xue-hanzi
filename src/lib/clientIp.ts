/** The visitor's address as Cloudflare saw it. A caller can't set this header, unlike x-forwarded-for. */
export function clientIp(req: Request): string {
  return req.headers.get("cf-connecting-ip") ?? "unknown";
}
