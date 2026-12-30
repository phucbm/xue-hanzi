/**
 * Adds the optional service binding BOOK (src/lib/book.ts) to wrangler.jsonc, for the deploy on GitHub only: the other
 * Worker's name is the secret BOOK_SERVICE, not in this repo. Without it the app deploys without the binding.
 */
import { readFileSync, writeFileSync } from "node:fs";

const service = process.env.BOOK_SERVICE;
if (!process.env.CI) throw new Error("For the deploy on GitHub only: it changes wrangler.jsonc");
if (!service) console.log("::warning::BOOK_SERVICE is not set: deployed without the BOOK binding");
else {
  const file = new URL("../wrangler.jsonc", import.meta.url);
  const text = readFileSync(file, "utf8");
  const self = '{ "binding": "WORKER_SELF_REFERENCE", "service": "hieu-chu-han" }';
  if (text.split(self).length !== 2) throw new Error("wrangler.jsonc: the services list has changed");
  writeFileSync(file, text.replace(self, `${self},\n    ${JSON.stringify({ binding: "BOOK", service, entrypoint: "Book" })}`));
  console.log("BOOK binding added");
}
