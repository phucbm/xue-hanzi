# v3.0.0

## What's new

### A lighter, faster app
- The dictionary now lives on the server. The browser no longer downloads a large dictionary file before the first search: search, word pages and lists ask the server.
- Search results, ranking and word pages are the same as before.

### New home
- The app now runs on Cloudflare Workers, with its data in Cloudflare D1.
- **Log in once more on each device** (History sheet).

### Changes
- The app needs the network: nothing is offline. It is still installable.
- AI explanation has new default models. A choice of a model that no longer exists falls back to the default.
- The unused AI handwriting route was removed. Drawing to search works as before.
