/**
 * backfill-flashcards.ts
 *
 * Creates a flashcard_cards row for every word in user_history that doesn't
 * already have one — catches words viewed before the auto-add-on-view hook
 * existed, or added to history through a path that doesn't call
 * upsertFlashcardOnView(). Safe to re-run anytime: existing cards are left
 * untouched (ON CONFLICT DO NOTHING), so it never resets SM-2 state or
 * un-excludes a blacklisted word.
 *
 * New cards get created_at = the word's original view timestamp (not "now"),
 * so month-bucket auto-decks stay accurate to when the word was actually
 * first looked up.
 *
 * Run: npm run backfill:flashcards            (the database on Cloudflare; needs Cloudflare credentials)
 *      npm run backfill:flashcards -- --local
 */
import { literal, query, runStatements } from "./d1.mts";

const GUEST_USER_ID = "anonymous";
const text = (v: string) => literal(["text", v]);

async function main() {
  const [history, cards] = await Promise.all([
    query("SELECT label, timestamp FROM user_history WHERE type = 'word'"),
    query(`SELECT simp FROM flashcard_cards WHERE user_id = ${text(GUEST_USER_ID)}`),
  ]);

  const existing = new Set(cards.map((r) => r.simp as string));
  const statements: string[] = [];

  for (const row of history) {
    const simp = row.label as string;
    if (!simp || existing.has(simp)) continue;
    existing.add(simp);
    const createdAt = text(new Date(Number(row.timestamp)).toISOString());
    statements.push(
      `INSERT INTO flashcard_cards (id, user_id, simp, due_at, created_at)
       VALUES (${[text(crypto.randomUUID()), text(GUEST_USER_ID), text(simp), createdAt, createdAt].join(", ")})
       ON CONFLICT(user_id, simp) DO NOTHING`,
    );
  }

  if (statements.length > 0) {
    await runStatements(statements);
  }

  console.log(`Added ${statements.length} new flashcard(s)`);
}

main();
