# AI Layer — Hiểu Chữ Hán

## Provider
- OpenRouter via OpenAI-compatible API (`https://openrouter.ai/api/v1/chat/completions`)
- Default model: `openai/gpt-oss-120b` (paid) for the logged-in owner, `google/gemma-4-31b-it:free` for a visitor (user-selectable in UI; see `src/lib/aiModels.ts`)
- Stream: SSE, temperature: 0, max_tokens: 16384

## Entry point
`src/lib/openrouter.ts` — `streamWordAnalysis(word, recentWords?, modelId?)` returns the model, an `AsyncGenerator<string>` and the usage, proxied via `POST /api/ai/stream`. Paid models need the owner's login: the route checks the session cookie (`src/lib/session.ts`), sent with the same-origin request.

Prompt template `public/prompts/word-analysis.md`, imported as text at build time.
Placeholders: `{{simp}}`, `{{trad}}`, `{{trad_line}}`, `{{dict_context}}`, `{{recent_words}}`

The route builds the whole prompt itself: the word must be in the dictionary (400 otherwise), its facts come from D1 (`src/lib/dictContext.ts`), and recent words are kept only when they are Chinese words. It then saves the finished answer in `ai_explanations` (`src/lib/saveAiExplanation.ts`). No action or route takes an answer from the browser, because the cache is shown to everyone. A visitor's answer never replaces a saved one; the owner's does.

## Model selection
`src/lib/aiModels.ts` — list of allowed OpenRouter models, free and paid. Client sends `modelId`; server validates via `isAllowedModel()`.
Resolution order: validated `modelId` from client → `getDefaultModel(loggedIn)`. The server decides `loggedIn` from the session cookie; a paid id without it is refused (401), and a visitor's default is free. A model removed from the list falls back to the default.

## Rate limiting
IP-based daily cap (`IP_DAILY_LIMIT`) tracked in D1 `ai_usage_log`. No client-side limit.

## Usage tracking
`src/components/PWATracker.tsx` — tracks AI explanation calls via counterapi.dev (anonymous hit counter, no user data).

## Env vars
- `OPENROUTER_API_KEY` — server-side only; route returns 503 if unset
