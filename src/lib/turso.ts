// The web build: fetch and WebSocket only, so it runs on Workers.
import { createClient } from "@libsql/client/web";

/**
 * The library hands this a Request from cross-fetch, whose Node build sends through node:http and fails on Workers.
 * Sent with the platform's own fetch instead.
 */
async function platformFetch(input: unknown): Promise<Response> {
  const req = input as Request;
  return fetch(req.url, {
    method: req.method,
    headers: [...req.headers],
    body: req.method === "GET" || req.method === "HEAD" ? undefined : await req.arrayBuffer(),
  });
}

function createTursoClient() {
  const url = process.env.TURSO_DATABASE_URL;
  const authToken = process.env.TURSO_AUTH_TOKEN;
  if (!url || !authToken) return null;
  return createClient({ url, authToken, fetch: platformFetch });
}

/**
 * The Turso client, or null without TURSO_DATABASE_URL / TURSO_AUTH_TOKEN. The schema is not created here: it lives in
 * db/migrations/ and is applied by hand with `npm run db:migrate` (a dump is saved first), before deploying code that
 * needs it. See .claude/docs/database.md.
 */
export const db = createTursoClient();
