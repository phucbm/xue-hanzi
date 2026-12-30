# Hiểu Chữ Hán — Architecture

## What the app does

Từ điển Trung - Hán Việt, phân tích chữ Hán, bộ thủ. The user types a Chinese word or pinyin; the app returns:
- Vietnamese meaning (from CVDICT)
- Sino-Vietnamese reading (from Unicode Unihan kVietnamese)
- English definitions, HSK level, frequency stats (from chinese-lexicon / CC-CEDICT)
- Character stroke animation (hanzi-writer → CDN)
- Etymology breakdown for single characters
- Related/compound words

Live at: **hieuchuhan.phucbm.com**

## Stack

| Layer | Choice |
|---|---|
| Framework | Next.js 16 App Router, React 19, TypeScript strict |
| Styling | Tailwind v4 (`@theme inline`), shadcn/ui components |
| PWA | `public/manifest.json` (installable); no service worker, nothing offline |
| Data | The dictionary: D1 database `hieuchuhan`, loaded from `data/dictionary.json`. The owner's data (history, flashcards, AI cache and usage) and the word index: D1 database `hieuchuhan-app`, schema in `db/migrations/` (`.claude/docs/database.md`) |
| Server | Next.js server runtime on Cloudflare Workers (`@opennextjs/cloudflare`): API routes (`src/app/api/`) and server actions (`src/app/actions/`) |
| Login | One owner, no accounts: the passphrase sets an httpOnly session cookie (`src/lib/session.ts`) |
| Deploy | GitHub Actions (`.github/workflows/deploy.yml`) on a push to `main` |

## Key architectural decision: the dictionary in D1

The browser downloads no dictionary; it asks the server.

1. **`scripts/build-dictionary.ts`** — run by hand to generate `data/dictionary.json` (116K words from `chinese-lexicon` enriched with CVDICT + kVietnamese). Committed to the repo. `chinese-lexicon` is a dev dependency: nothing the app builds imports it.
2. **`scripts/dict-load.mts`** — loads that file into the D1 table `words` (a new table, counts compared, then renamed). `dict_meta` keeps the file's SHA-256, so an unchanged file is skipped. `--local` loads the database `next dev` uses.
3. **`src/core/server-dictionary.ts`** — search (one SQL query, ranked by boost × relevance), word pages, list lookups and HSK levels. Every nested key is fetched in one query.
4. **Routes** `src/app/api/dict/`: `GET search?q=` (20 results), `GET word?q=` (a word page's entries), `POST words` (up to 500 exact lookups). Queries are cut at 40 characters and limited to 120 requests a minute per address; the GETs are cached a day in the browser.
5. **`src/app/actions.ts`** — plain `fetch` calls to those routes (`searchWords`, `suggestWords`, `getWordEntries`, `getListEntries`, `getRowEntries`).

A search reads every row (about 0.1–0.2 s in D1), and D1 runs one query at a time per database. `npx tsx scripts/dict-parity.mts` compares the results with the browser dictionary this replaced.

## Cloudflare

- `wrangler.jsonc`: bindings `DICT` and `APP_DB` (D1), `DICT_LIMIT` (rate limit), `IMAGES`, `ASSETS`; `APP_ENV` names the service in Langfuse. `open-next.config.ts` has no incremental cache (no ISR).
- The Worker is built **only on GitHub**, never on a developer's machine: the adapter can copy `.env` files into its output.
- Runtime secrets are Worker secrets (`wrangler secret put`): `HISTORY_PASSPHRASE`, `OPENROUTER_API_KEY`, `DISCORD_WEBHOOK_URL`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_BASE_URL`. GitHub holds `CLOUDFLARE_API_TOKEN`, the variable `CLOUDFLARE_ACCOUNT_ID` and, for the build, `NEXT_PUBLIC_COUNTERAPI_KEY`.
- Langfuse is given the platform's `fetch` (`src/lib/langfuseExporter.ts`): its Node transport doesn't work on Workers.
- No disk: the prompts in `public/prompts/` are imported as text (turbopack rule in `next.config.ts`). The visitor's address is `cf-connecting-ip`.
- The app is served at `hieuchuhan.phucbm.com`, a custom domain of the Worker (`routes` in `wrangler.jsonc`). The `workers.dev` address is off.

### Going back to Vercel

The last Vercel deployment (before the move) is kept, and `vercel.json` stops Vercel from building newer commits. It reads and writes the old Turso database, so anything saved in D1 since the move has to be carried over by hand. In order:

1. Remove the Worker's custom domain (Cloudflare dashboard: the Worker, Settings, Domains).
2. Add the DNS record `hieuchuhan.phucbm.com CNAME e138b8a9f73ab45d.vercel-dns-017.com`, DNS only.
3. Put `main` back to the tree before merge `c60b64a` in a new commit, keeping `vercel.json`, and push. The study repo must then read the dictionary from `public/data/dictionary.json` again.
4. Dump D1 (`npm run db:dump`) before anything else is done with the data.

## The private book (optional)

For the logged-in owner, a word page shows one more entry, from a private dictionary, and the search finds words by Vietnamese meaning. It lives in another Worker of the owner's, reached through the service binding `BOOK` (added at deploy time by `scripts/book-binding.mjs` from the GitHub secret `BOOK_SERVICE`; not in `wrangler.jsonc`): a call from Worker to Worker, with no key and no public address. It is optional: without the binding the routes answer 503 and the page shows nothing of it, so a clone only has to remove that line of `wrangler.jsonc`. `next dev` never has it.

- `src/lib/book.ts` is the only file that touches the binding (5 s limit a call).
- Routes `src/app/api/book/`: `GET word?q=`, `GET meaning?q=`, `GET scan?id=` (a redirect to a picture link good for 10 minutes). Each checks, in this order: the owner's login (401), the binding (503), the input (400), then calls. Every answer is `Cache-Control: private, no-store`.
- `src/components/word/BookEntry.tsx` asks for itself and keeps the answer there: it never joins `WordEntry`, so it can't reach the AI prompt, the raw-data dialog or a cache.
- The book is under copyright and this repo is public: none of its text goes into the repo, tests, logs, the app's databases, Langfuse, OpenRouter or the issue report. Tests use invented words. The name on screen comes from the book's own answer.
- One word or one search at a time, as asked for: no list, no prefetch, no export.

## Data sources

| File | Origin | Content |
|---|---|---|
| `data/dictionary.json` | Built by `scripts/build-dictionary.ts` | All entries: simp/trad, pinyin, EN defs, VI meaning, Sino-Viet, etymology, stats |
| `src/data/cvdict.json` | Parsed from `CVDICT.u8` by `scripts/parse-cvdict.ts` | Vietnamese meanings, keyed by simplified char |
| `src/data/kVietnamese.json` | Unicode Unihan 12.1 | Sino-Vietnamese readings, keyed by char |
| `node_modules/chinese-lexicon` | CC-CEDICT + Outlier Linguistics | EN defs, pinyin, etymology, HSK, frequency |

## Layout (desktop ≥1024px)

```
┌──────────────┬──────────────────────────────────────────────┐
│  HchSidebar  │  SidebarInset (<main>)                       │
│  shadcn      │                                              │
│  inset       │  header: SidebarTrigger | breadcrumb |       │
│              │          Search button | Notebook button      │
│  Logo        │                                              │
│  Nav links   │  ContentArea (scrollable)                    │
│  HchNavUser  │    welcome state  OR  WordTabs               │
└──────────────┴──────────────────────────────────────────────┘

SearchDialog (Cmd+K modal, 900px wide):
┌─────────────────────────┬──────────────────────┐
│  Text search (60%)      │  Handwriting (40%)   │
│  input + Search button  │  canvas + candidates │
│  results list           │                      │
└─────────────────────────┴──────────────────────┘

RightSheet (slides from right): history + notes tabs
```

## Layout (mobile <1024px)

```
┌────────────────────────────┐
│  header: hamburger | word  │
│          Search | Notebook │
├────────────────────────────┤
│  ContentArea (scrollable)  │
│  WordTabs                  │
└────────────────────────────┘

SearchDialog: mode toggle at top (Gõ / Viết tay), one panel at a time
RightSheet: slides from right
```

## Component tree

```
app/
  layout.tsx                  — fonts, metadata (version in title)
  page.tsx                    — all state lives here; openWord() is the single navigation handler
  actions.ts                  — searchWords / suggestWords / getWordEntries (fetch the dictionary routes)

components/
  layout/
    AppLayout.tsx             — header, nav (Flashcards link once logged in), search, right sheet
    AppLayoutWithHistory.tsx  — AppLayout wired to useHistory() for routes outside the home page
    content-area.tsx          — main content pane: welcome state or WordTabs
    right-sheet.tsx           — right-side sheet: history, and the passphrase login
    HistoryList.tsx           — the lookup history list + login/logout
  search/
    search-dialog.tsx         — Cmd+K dialog: text input + Search button + handwriting pad
    WordRow.tsx               — generic row: simp + trad + pinyin + vi
    BookMeanings.tsx          — the second group of results, by Vietnamese meaning (owner only)
  word/
    WordTabs                  — tab strip: compound word → one tab per char
    WordTabContent            — content for a single tab
    WordInfoBox               — pinyin, Sino-Viet, VI/EN defs, stats
    StrokeBox                 — hanzi-writer stroke animation
    EtymologySection          — component breakdown diagram
    RelatedSection            — topWords chip list
    DefinitionSection         — definitions list
    BookEntry                 — the private book's entry, owner only ("The private book")
    WordAIExplanation         — AI explanation (OpenRouter, see agents.md)
    WordMaterialNote          — "Đã gặp ở": the owner's course lessons holding the word (material_words)
    AddToFlashcardsButton     — decks, exclude, mark hard, forget
  shared/
    WordBadge                 — compact simp+pinyin chip
  HandwritingPad.tsx          — canvas for drawing; Pointer Events; Undo + Clear buttons

core/
  server-dictionary.ts        — search + lookup on D1
  segmenter.ts                — isCompound(), segmentWord() — splits compounds into chars
  handwriting.ts              — HandwritingRecognizer: Web Worker lifecycle for hanzi_lookup WASM
  types.ts                    — WordEntry, WordSummary, ViewedWord, etc.

hooks/
  useHistory                  — lookup history: localStorage, synced to D1 (`/api/history*`) when logged in
```

## Search flow

See `.claude/docs/ux-search.md` for the full interaction spec.

Summary: user opens SearchDialog (Cmd+K or button) → types or draws → clicks **Tìm** or presses Enter → results appear → clicks a result → `openWord(simp)` → `getWordEntries(simp)` → `WordTabs` → dialog closes.

## History flow

`openWord(simp)` → `addWordEntry()` (useHistory) → localStorage, and when logged in `PUT /api/history/<id>` → D1 `user_history` (one row per word or search, last time and count). Logged in, a viewed word also becomes a flashcard (`upsertFlashcardOnView`, `.claude/docs/flashcards.md`).

## PWA

The app is installable (`public/manifest.json`) and needs the network. `public/sw.js` only removes the service worker an older build installed: it deletes every cache, unregisters itself and reloads the open pages once. The app never registers it.
