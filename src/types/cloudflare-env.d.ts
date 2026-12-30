import type { DictDb } from "@/core/server-dictionary";

// The bindings of wrangler.jsonc that the app reads through getCloudflareContext().env.
declare global {
  interface CloudflareEnv {
    DICT: DictDb;
    DICT_LIMIT?: { limit(options: { key: string }): Promise<{ success: boolean }> };
  }
}
