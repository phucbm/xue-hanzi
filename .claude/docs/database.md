# Databases

Two D1 databases. The dictionary (`hieuchuhan`, table `words`, read only, public data) is filled by `scripts/dict-load.mts` from `data/dictionary.json`; see `.claude/docs/architecture.md`. The owner's data is in `hieuchuhan-app` (binding `APP_DB`), described here.

## The app's database

The app reaches it through `appDb()` (`src/lib/appDb.ts`): `execute` and `batch`, on the binding of the current request. `batch` is D1's: one transaction. Nothing creates or changes the schema at run time. Scripts reach it through wrangler (`scripts/d1.mts`), so they need Cloudflare credentials, or `--local` for the database `next dev` uses.

D1 takes at most 100 bound values a query and 100 KB a statement: a list goes in as one JSON value through `json_each(?)`. Foreign keys are always enforced.

## Migrations

- `db/migrations/NNN-name.sql`, applied in order and recorded in `schema_migrations (version, name, applied_at)`.
- `npm run db:migrate -- --dry` lists the pending ones; `npm run db:migrate` applies them. Before each one it saves a full dump to `db/dumps/` (git-ignored, mode 600) and prints the Time Travel bookmark. Each migration runs as one file with its `schema_migrations` row: whole or not at all.
- Run the migration before deploying code that needs it. A migration only adds (tables, columns with a default, indexes); it never drops or renames a column another reader uses.
- A migration runs once, so a plain `ALTER TABLE ... ADD COLUMN` is right (SQLite has no `ADD COLUMN IF NOT EXISTS`).
- `001-baseline.sql` is all `IF NOT EXISTS`, so a new database gets everything from it.
- A new clone's local database: `npm run db:migrate -- --local`, and `npm run dict:load -- --local` for the dictionary.

## Dump, restore, Time Travel

- `npm run db:dump` saves schema and every row (`-- --local` for the local one).
- Restore a dump into an **empty** database: `npx wrangler d1 execute hieuchuhan-app --remote --file db/dumps/<file>.sql`.
- D1 keeps every minute of the last 30 days: `npx wrangler d1 time-travel info hieuchuhan-app` gives a bookmark, `npx wrangler d1 time-travel restore hieuchuhan-app --bookmark=<id>` (or `--timestamp=<time>`) goes back, over what is there.

## From Turso

The data was copied from Turso, which the version on Vercel still writes. Turso is only read:

```
npx tsx --env-file=.env.local scripts/turso-to-d1.mts            full copy (refuses if D1 has rows Turso doesn't)
... --check                                                       compare: row count and hash per table
... --merge [--since <ISO time>]                                  add what D1 lacks, take the newer version, never delete
... --local    --skip <table,table>
```

`--merge` leaves `material_words` and `schema_migrations` alone. Without `--since` it brings back rows deleted in D1 since the copy. A row's "time" is its own column (cards: the newest of created, reviewed, excluded, flagged), so taking a flag or an exclusion away on the Turso side is not carried over.

## Who owns which table

| Table | Owner | Others that use it |
| --- | --- | --- |
| `user_history`, `user_words`, `flashcard_*`, `notebook_*`, `ai_*`, `word_etymology_links`, `schema_migrations` | this app (`db/migrations/`) | the study repo `phucbm/ou-chinese-language` reads cards and reviews (`pnpm sync`, `pnpm db:material`) |
| `material_words` | the study repo `phucbm/ou-chinese-language` (`pnpm db:material` creates and rebuilds it) | this app reads it (where a word was met, course and lesson decks) |

A change to a column the study repo uses: add the new column first, deploy both, drop nothing.

## Login

The owner's passphrase (`HISTORY_PASSPHRASE`) is typed once per device; `/api/auth/login` sets an httpOnly cookie signed with it (`src/lib/session.ts`). Every `/api/history*` route and every flashcard server action checks it; `/flashcards` redirects home without it. Word pages stay public: for a visitor, the flashcard reads return nothing and the auto-add on view does nothing.
