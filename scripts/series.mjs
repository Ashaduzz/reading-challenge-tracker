// Series, for the matching spines on the shelf.
//
// series.json at the repository root lists which books belong to a series
// and their number in it. Books are matched by title and author the same way
// as covers.json. The build adds { name, n } to each listed book; the page
// gives a series one colour and shows the number at the foot of the spine.

import { readFile } from "node:fs/promises";
import path from "node:path";

import { sameBook } from "./bookorbit-sync.mjs";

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

// Sets book.series = { name, n } on each listed book, in place.
export function applySeries(books, entries) {
  for (const book of books) {
    const hit = entries.find((e) => sameBook(e, book));
    if (hit) book.series = hit.n ? { name: hit.name, n: hit.n } : { name: hit.name };
  }
  return books;
}
