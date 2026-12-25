// Looks a book up on Open Library. Used by the BookOrbit sync for books that
// have no good cover or Goodreads link yet. Returns
// { url, page_count, goodreads_id, isbn } (any of them may be null), or null
// when nothing matched. Never throws.
//
// The lookup tries, in order: the book's Goodreads ID (so the cover is the
// same edition Goodreads shows), its ISBN, then its title and author. A
// title search only counts when the title and author really match.

import { closeBook, sameBook } from "./bookorbit-sync.mjs";
import { cleanSynopsis } from "./synopsis.mjs";

const SEARCH = "https://openlibrary.org/search.json";
const HEADERS = { "User-Agent": "ReadingSite/2.0 (personal static site)" };
const TIMEOUT_MS = 15000;
const FIELDS = [
  "key",
  "title",
  "author_name",
  "cover_i",
  "number_of_pages_median",
  "id_goodreads",
  "isbn",
  "language",
  "editions",
  "editions.cover_i",
  "editions.id_goodreads",
  "editions.isbn",
  "editions.language",
].join(",");

// Open Library sometimes stores a whole Goodreads URL instead of the number.
export function goodreadsIdOf(value) {
  const m = /^(?:https?:\/\/(?:www\.)?goodreads\.com\/book\/show\/)?(\d{1,12})(?:[.\-_/].*)?$/.exec(
    String(value ?? "").trim()
  );
  return m ? m[1] : null;
}

async function search(params, fetchImpl, fields = FIELDS) {
  const query = new URLSearchParams({ ...params, limit: "5", fields });
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const res = await fetchImpl(`${SEARCH}?${query}`, {
        headers: HEADERS,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data.docs) ? data.docs : [];
    } catch {
      // Open Library drops connections now and then; try once more.
    }
  }
  return [];
}

const englishIsbn = (list) =>
  (Array.isArray(list) ? list : []).find((i) => /^97[89][01]\d{9}$/.test(i)) ||
  null;

function fromDoc(doc) {
  const edition = doc.editions?.docs?.[0];
  const coverId = Number(edition?.cover_i) || Number(doc.cover_i);
  const pages = Number(doc.number_of_pages_median);
  const goodreads =
    [...(edition?.id_goodreads || []), ...(doc.id_goodreads || [])]
      .map(goodreadsIdOf)
      .find(Boolean) || null;
  return {
    url:
      Number.isInteger(coverId) && coverId > 0
        ? `https://covers.openlibrary.org/b/id/${coverId}-L.jpg`
        : null,
    page_count: Number.isInteger(pages) && pages > 0 ? pages : null,
    goodreads_id: goodreads,
    isbn: englishIsbn(edition?.isbn) || englishIsbn(doc.isbn),
  };
}

// Open Library's description of a book as a synopsis, or null: the first
// usable one among the results that are this very book, not a box set or a
// book with a similar name. A search of its own, because Open Library answers
// with an error when descriptions and editions are asked for together.
export async function lookupSynopsis(book, fetchImpl = fetch) {
  if (!book?.title) return null;
  const docs = await search(
    { title: String(book.title), author: String(book.author || ""), lang: "en" },
    fetchImpl,
    "key,title,author_name,description"
  );
  for (const doc of docs) {
    if (!closeBook({ title: doc.title, author: (doc.author_name || [])[0] }, book)) continue;
    const text = cleanSynopsis(doc.description?.value ?? doc.description);
    if (text) return text;
  }
  return null;
}

export async function lookupBook(book, fetchImpl = fetch) {
  if (!book?.title) return null;
  const goodreads = goodreadsIdOf(book.goodreads_id);
  if (goodreads) {
    const [doc] = await search({ q: `id_goodreads:${goodreads}` }, fetchImpl);
    if (doc) return { ...fromDoc(doc), goodreads_id: goodreads };
  }
  if (book.isbn && /^[0-9X]{10,13}$/.test(book.isbn)) {
    const [doc] = await search({ q: `isbn:${book.isbn}` }, fetchImpl);
    if (doc) return fromDoc(doc);
  }
  const docs = await search(
    { title: String(book.title), author: String(book.author || ""), lang: "en" },
    fetchImpl
  );
  const matches = docs.filter((d) =>
    sameBook({ title: d.title, author: (d.author_name || [])[0] }, book)
  );
  // Prefer the match that has a cover and a Goodreads ID.
  const best =
    matches.find((d) => d.cover_i && d.id_goodreads) ||
    matches.find((d) => d.cover_i) ||
    matches[0];
  return best ? fromDoc(best) : null;
}

