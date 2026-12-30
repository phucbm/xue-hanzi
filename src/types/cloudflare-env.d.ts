import type { DictDb } from "@/core/server-dictionary";

// The bindings of wrangler.jsonc that the app reads through getCloudflareContext().env.
declare global {
  interface AppD1Statement {
    bind(...values: unknown[]): AppD1Statement;
    all(): Promise<{ results: Record<string, unknown>[] }>;
  }
  /** The part of a D1 database the app uses; batch() is one transaction. */
  interface AppD1 {
    prepare(sql: string): AppD1Statement;
    batch(statements: AppD1Statement[]): Promise<{ results: Record<string, unknown>[] }[]>;
  }

  interface CloudflareEnv {
    DICT: DictDb;
    APP_DB?: AppD1;
    BOOK?: import("@/lib/bookTypes").Book;
    DICT_LIMIT?: { limit(options: { key: string }): Promise<{ success: boolean }> };
  }
}
