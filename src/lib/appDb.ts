import { getCloudflareContext } from "@opennextjs/cloudflare";

export type Statement = string | { sql: string; args?: unknown[] };

export interface AppDb {
  execute(statement: Statement): Promise<{ rows: Record<string, unknown>[] }>;
  /** One transaction: every statement is applied, or none. */
  batch(statements: Statement[]): Promise<{ rows: Record<string, unknown>[] }[]>;
}

/**
 * The app's D1 database (history, flashcards, AI cache and usage, the word index) for the current request, or null
 * without the APP_DB binding. Taken per call, never kept: a Worker's bindings belong to its request. The schema is not
 * created here: it lives in db/migrations/ and is applied by hand with `npm run db:migrate`, before deploying code that
 * needs it. See .claude/docs/database.md.
 */
export function appDb(): AppDb | null {
  const d1 = getCloudflareContext().env.APP_DB;
  if (!d1) return null;
  const prepare = (s: Statement) =>
    typeof s === "string" ? d1.prepare(s) : d1.prepare(s.sql).bind(...(s.args ?? []));
  return {
    execute: async (statement) => ({ rows: (await prepare(statement).all()).results }),
    batch: async (statements) => (await d1.batch(statements.map(prepare))).map((r) => ({ rows: r.results })),
  };
}
