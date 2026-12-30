import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { DictDb } from "@/core/server-dictionary";

/** The D1 dictionary of the current request. */
export function dictDb(): DictDb {
  return getCloudflareContext().env.DICT;
}
