// Series, for the matching spines on the shelf.
//
// A book's series comes from BookOrbit by itself (book-extras.mjs), so nothing
// has to be listed here for a new book. series.json at the repository root is
// for corrections: it lists books whose series or number should be different,
// matched by title and author the same way as covers.json, and it wins. The
// page gives a series one colour and shows the number at the foot of the spine.

import { readFile } from "node:fs/promises";
import path from "node:path";

import { authorKey, sameBook } from "./bookorbit-sync.mjs";

const MAX_NAME = 80;

export async function loadSeries(root) {
  let raw;
  try {
    raw = await readFile(path.join(root, "series.json"), "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return [];
    throw err;
  }
  return cleanSeries(JSON.parse(raw).series);
}

// One entry per book: { title, author, name, n }.
export function cleanSeries(list) {
  const out = [];
  for (const s of Array.isArray(list) ? list : []) {
    const name = typeof s?.name === "string" ? s.name.trim().slice(0, MAX_NAME) : "";
    if (!name || typeof s.author !== "string" || !Array.isArray(s.books)) continue;
    for (const b of s.books) {
      if (typeof b?.title !== "string" || !b.title.trim()) continue;
      const n = Number.isInteger(b.n) && b.n > 0 && b.n < 1000 ? b.n : null;
      out.push({ title: b.title, author: s.author, name, n });
    }
  }
  return out;
}

// Sets book.series = { name, n } on each listed book, in place. A book that
// isn't listed keeps the series it came with, under the listed name when the
// two are the same: BookOrbit's "The Mistborn Saga" is "Mistborn" here, so a
// new Mistborn book joins the set that is already on the shelf.
export function applySeries(books, entries) {
  const names = new Map();
  const key = (book) => `${authorKey(book.author)}|${book.series.name}`;
  const listed = new Set();
  for (const book of books) {
    const hit = entries.find((e) => sameBook(e, book));
    if (!hit) continue;
    listed.add(book);
    if (book.series && !names.has(key(book))) names.set(key(book), hit.name);
    book.series = hit.n ? { name: hit.name, n: hit.n } : { name: hit.name };
  }
  for (const book of books) {
    if (listed.has(book) || !book.series) continue;
    const name = names.get(key(book));
    if (name) book.series = { ...book.series, name };
  }
  return books;
}
