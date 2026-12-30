import type { AppDb } from "@/lib/appDb";
import { GUEST_USER_ID } from "@/lib/aiConstants";

/**
 * Keeps an AI answer in the shared cache. Called only by the AI route, with the text it received from the model, so a
 * caller can't store text of their own. A visitor's answer never replaces one that is there; the owner's does.
 */
export async function saveAiExplanation(
  db: AppDb,
  { simp, content, model, replace }: { simp: string; content: string; model: string; replace: boolean }
): Promise<void> {
  const onConflict = replace
    ? `DO UPDATE SET content = excluded.content, model = excluded.model, generated_at = excluded.generated_at`
    : `DO NOTHING`;
  await db.execute({
    sql: `INSERT INTO ai_explanations (simp, user_id, content, model, generated_at)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(simp, user_id) ${onConflict}`,
    args: [simp, GUEST_USER_ID, content, model, new Date().toISOString()],
  });
}
