// Chosen covers that always win.
//
// covers.json at the repository root lists a cover for some books. Whatever
// books.json, the BookOrbit sync or the site build would otherwise use, a
// book listed there gets that cover. Books are matched by title and author
// the same way the BookOrbit sync matches them, so "Mistborn: The Final
// Empire" in covers.json still finds "The Final Empire" in books.json.
//
// The one exception is a cover you set yourself in BookOrbit (cover_source
// "bookorbit-custom"): that is your newest choice, so it stays.

import { readFile } from "node:fs/promises";
import path from "node:path";

import { sameBook } from "./bookorbit-sync.mjs";

export async function loadCoverOverrides(root) {
  let raw;
  try {
    raw = await readFile(path.join(root, "covers.json"), "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return [];
    throw err;
  }
  const list = JSON.parse(raw).covers;
  return (Array.isArray(list) ? list : []).filter(
    (c) => c && c.title && c.cover_url
  );
}

export function coverFor(book, overrides) {
  return overrides.find((c) => sameBook(c, book))?.cover_url || null;
}

// Sets each listed book's cover_url in place. Returns the books it changed.
export function applyCoverOverrides(books, overrides) {
  const changed = [];
  for (const book of books) {
    if (!book || !book.title || book.cover_source === "bookorbit-custom")
      continue;
    const url = coverFor(book, overrides);
    if (url && (book.cover_url !== url || book.cover_file)) {
      book.cover_url = url;
      delete book.cover_file;
      book.cover_source = "covers.json";
      changed.push(book);
    }
  }
  return changed;
}
