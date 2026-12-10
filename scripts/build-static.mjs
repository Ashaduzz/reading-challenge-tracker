// Finishes the static (GitHub Pages) build after `vite build`:
//   1. Copies books.json into client/dist. A book listed in covers.json gets
//      the cover chosen there; any other book with no cover_url gets one
//      looked up online (Google Books, then Open Library).
//   2. Copies index.html to 404.html so links like /u/joy/year/2026 work on
//      GitHub Pages, which has no server to route them.
//
// Usage: node scripts/build-static.mjs   (run from the repository root)

import { copyFile, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

import { applyCoverOverrides, loadCoverOverrides } from "./cover-overrides.mjs";

const require = createRequire(import.meta.url);
const { fetchCoverUrl } = require("../server/scraper.js");

const root = path.resolve(
  path.dirname(new URL(import.meta.url).pathname),
  ".."
);
const dist = path.join(root, "client", "dist");

async function findCover(book) {
  try {
    const result = await Promise.race([
      fetchCoverUrl(book.title, book.author || ""),
      new Promise((resolve) => setTimeout(() => resolve(null), 15000)),
    ]);
    if (!result) return null;
    return result.google_covers[0] || result.openlibrary_covers[0] || null;
  } catch {
    return null;
  }
}

const raw = JSON.parse(await readFile(path.join(root, "books.json"), "utf8"));
const books = Array.isArray(raw.books) ? raw.books : [];

const chosen = applyCoverOverrides(books, await loadCoverOverrides(root));

let found = 0;
for (const book of books) {
  if (!book || !book.title || book.cover_url || book.cover) continue;
  const cover = await findCover(book);
  if (cover?.url) {
    book.cover_url = cover.url;
    if (book.page_count == null && cover.page_count)
      book.page_count = cover.page_count;
    found += 1;
  }
}

await writeFile(
  path.join(dist, "books.json"),
  `${JSON.stringify(raw, null, 2)}\n`
);
await copyFile(path.join(dist, "index.html"), path.join(dist, "404.html"));

console.log(
  `Static site ready in client/dist (${books.length} books, ${chosen.length} covers from covers.json, ${found} looked up).`
);
