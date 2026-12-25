// Gives every book its best cover, a Goodreads link, a synopsis and any detail
// still missing (series, genre, page count). Run by the BookOrbit sync after
// it has merged the reading data, for every book on the site, in Up next or
// added in the owner editor, so nothing about a new book is filled in by hand.
//
// Cover, first one that applies:
//   1. a cover you uploaded or picked yourself in BookOrbit ("custom")
//   2. the cover chosen for the book in covers.json
//   3. BookOrbit's cover from your own ebook file, when it is high resolution
//      (at least 1000 px tall)
//   4. the cover the book already has
//   5. Open Library's cover for the edition Goodreads lists (found by the
//      Goodreads ID or ISBN), else for the best title and author match
//   6. BookOrbit's cover, even at a lower resolution
// BookOrbit covers need the API key to download, so they are saved in
// covers/bookorbit/ (named by BookOrbit book ID and cover version) and served
// from this site like every other cover. Files no book uses are deleted.
//
// Goodreads link, first one that applies:
//   1. the Goodreads ID in your BookOrbit book's metadata (book/show/<id>)
//   2. the link the book already has
//   3. the book's ISBN from BookOrbit (book/isbn/<isbn>, Goodreads redirects)
//   4. a Goodreads ID or ISBN found on Open Library
//   5. a Goodreads search for the title and author
// Goodreads itself is never fetched: it has no public API and its terms do
// not allow scraping, so these are only links.
//
// Synopsis, first one that applies (always cleaned by synopsis.mjs):
//   1. one typed into books.json by hand (it has no synopsis_source)
//   2. the description in BookOrbit, which follows later changes there
//   3. the synopsis the book already has
//   4. Open Library's description, else the one in Apple Books
//
// Series name and number follow BookOrbit (series.json still wins at build
// time). Genre and page count are only filled in where there is none. When a
// detail can't be found anywhere, details_checked holds the day of the last
// try and it is tried again RETRY_DAYS later.

import { createHash } from "node:crypto";
import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import { lookupApple } from "./apple-books.mjs";
import { genresOf } from "./bookorbit-sync.mjs";
import { goodreadsIdOf, lookupBook, lookupSynopsis } from "./cover-lookup.mjs";
import { coverFor } from "./cover-overrides.mjs";
import { imageInfo } from "./image-info.mjs";
import { cleanSynopsis } from "./synopsis.mjs";

export const COVER_DIR = "covers/bookorbit";
export const HIGH_RES_HEIGHT = 1000;
const MIN_HEIGHT = 300;
const MAX_COVER_BYTES = 4 * 1024 * 1024;
const TIMEOUT_MS = 20000;
export const RETRY_DAYS = 7;
// A shorter Open Library synopsis is only kept if Apple has nothing longer.
const GOOD_SYNOPSIS = 200;

export const COVER_SOURCES = {
  custom: "bookorbit-custom",
  bookorbit: "bookorbit",
  chosen: "covers.json",
  openLibrary: "openlibrary",
};

// ------------------------------------------------------------- Goodreads

export function goodreadsUrl({ id, isbn, title, author } = {}) {
  const gr = goodreadsIdOf(id);
  if (gr) return `https://www.goodreads.com/book/show/${gr}`;
  const cleanIsbn = String(isbn || "").replace(/[^0-9X]/gi, "");
  if (/^(\d{9}[\dX]|\d{13})$/i.test(cleanIsbn))
    return `https://www.goodreads.com/book/isbn/${cleanIsbn.toUpperCase()}`;
  const words = [title, author && author !== "Unknown" ? author : ""]
    .filter(Boolean)
    .join(" ")
    .trim();
  return words
    ? `https://www.goodreads.com/search?q=${encodeURIComponent(words)}`
    : null;
}

export const isGoodreadsSearch = (url) =>
  /^https:\/\/www\.goodreads\.com\/search\?/.test(String(url || ""));

// ------------------------------------------------------- BookOrbit covers

function orbitCoverInfo(detail) {
  if (!detail || !/^\d{1,12}$/.test(String(detail.id))) return null;
  // The book list says hasCover; the details list the cover itself.
  const ebook = detail.covers?.ebook;
  if (detail.hasCover === false || (!ebook && !detail.hasCover)) return null;
  return {
    id: String(detail.id),
    // BookOrbit changes coverVersion whenever the cover changes.
    version: createHash("sha256")
      .update(String(detail.coverVersion ?? ""))
      .digest("hex")
      .slice(0, 12),
    custom: detail.coverSource === "custom",
    height: Number(ebook?.height) || 0,
  };
}

async function exists(file) {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

// Downloads a BookOrbit cover once and returns its path in the repository,
// or null when it can't be had.
export async function saveOrbitCover(cover, { root, api, fetchImpl = fetch }) {
  const base = `${cover.id}-${cover.version}`;
  for (const ext of ["jpg", "png", "webp"]) {
    const rel = `${COVER_DIR}/${base}.${ext}`;
    if (await exists(path.join(root, rel))) return rel;
  }
  if (!api?.apiKey) return null;
  try {
    const res = await fetchImpl(
      `${api.baseUrl}/api/v1/books/${cover.id}/cover?size=display`,
      {
        headers: { Accept: "image/*", "X-Api-Key": api.apiKey },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      }
    );
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_COVER_BYTES) return null;
    const info = imageInfo(buf);
    if (!info || info.height < MIN_HEIGHT || info.width < MIN_HEIGHT / 2)
      return null;
    const rel = `${COVER_DIR}/${base}.${info.type}`;
    await mkdir(path.join(root, COVER_DIR), { recursive: true });
    await writeFile(path.join(root, rel), buf);
    return rel;
  } catch {
    return null;
  }
}

function useFile(book, rel, source) {
  book.cover_file = rel;
  delete book.cover_url;
  book.cover_source = source;
}

function useUrl(book, url, source) {
  book.cover_url = url;
  delete book.cover_file;
  book.cover_source = source;
}

// --------------------------------------------------------------- details

export const SYNOPSIS_SOURCES = { orbit: "bookorbit", openLibrary: "openlibrary", apple: "apple" };

function setSeries(book, detail) {
  if (!detail || !("seriesName" in detail)) return;
  const name = String(detail.seriesName ?? "").replace(/\s+/g, " ").trim();
  // Some memoirs come with their author as the "series".
  if (!name || name.toLowerCase() === String(book.author).toLowerCase()) {
    delete book.series;
    delete book.series_number;
    return;
  }
  book.series = name;
  // "1", but also "2.5" for a novella, which gets no number.
  const n = Number(detail.seriesIndex ?? NaN);
  if (Number.isInteger(n) && n > 0) book.series_number = n;
  else delete book.series_number;
}

function setSynopsis(book, text, source) {
  if (!text) return;
  book.synopsis = text;
  book.synopsis_source = source;
}

const missingDetail = (book) => !book.synopsis || book.page_count == null || !book.genre?.length;

function triedLately(book, today) {
  const days = (Date.parse(today) - Date.parse(book.details_checked ?? "")) / 86400000;
  return days >= 0 && days < RETRY_DAYS;
}

// Fills in what BookOrbit didn't have. lookup is the book's Open Library
// lookup; it gives null when this run has no lookups left, and spend() false.
async function fillDetails(book, { lookup, spend, fetchImpl, today }) {
  if (!missingDetail(book)) {
    delete book.details_checked;
    return;
  }
  if (triedLately(book, today)) return;
  if (book.page_count == null) {
    const hit = await lookup();
    if (hit === null) return;
    if (hit.page_count) book.page_count = hit.page_count;
  }
  const wanted = !book.synopsis;
  if (wanted) {
    if (!spend()) return;
    setSynopsis(book, await lookupSynopsis(book, fetchImpl), SYNOPSIS_SOURCES.openLibrary);
  }
  if ((wanted && (book.synopsis || "").length < GOOD_SYNOPSIS) || !book.genre?.length) {
    const apple = await lookupApple(book, fetchImpl);
    if (wanted && (apple?.synopsis || "").length > (book.synopsis || "").length)
      setSynopsis(book, apple.synopsis, SYNOPSIS_SOURCES.apple);
    if (!book.genre?.length) {
      // "Fiction" is genresOf's guess for tags it doesn't know.
      const genre = genresOf({ genres: apple?.genres }).filter((g) => g !== "Fiction");
      if (genre.length) book.genre = genre;
    }
  }
  if (missingDetail(book)) book.details_checked = today;
  else delete book.details_checked;
}

// ------------------------------------------------------------------ main

// Sets the cover, goodreads_url, synopsis and details on each book in place. details maps a
// BookOrbit book ID to that book's details from the API. Returns the books
// that changed.
export async function enrichBooks(
  books,
  { details = new Map(), pins = [], root, api, fetchImpl = fetch, maxLookups = 40, today = new Date().toISOString().slice(0, 10) }
) {
  const changed = [];
  let lookups = 0;
  const spend = () => lookups < maxLookups && ++lookups > 0;

  for (const book of books) {
    if (!book || !book.title) continue;
    const before = JSON.stringify(book);
    const detail =
      book.bookorbit_id != null ? details.get(Number(book.bookorbit_id)) : null;
    const orbitGoodreads = goodreadsIdOf(detail?.providerIds?.goodreads);
    const orbitIsbn = detail?.isbn13 || detail?.isbn10 || null;

    // One Open Library lookup at most per book and run, and only when needed.
    let found;
    const lookup = async () => {
      if (found !== undefined) return found;
      if (!spend()) return null;
      found =
        (await lookupBook(
          {
            title: book.title,
            author: book.author,
            goodreads_id: orbitGoodreads,
            isbn: orbitIsbn,
          },
          fetchImpl
        )) || false;
      return found;
    };

    // Goodreads link.
    if (orbitGoodreads) {
      book.goodreads_url = goodreadsUrl({ id: orbitGoodreads });
    } else if (!book.goodreads_url) {
      if (orbitIsbn) book.goodreads_url = goodreadsUrl({ isbn: orbitIsbn });
      else {
        const hit = await lookup();
        // null means the lookup budget ran out: try again next run.
        if (hit !== null)
          book.goodreads_url = goodreadsUrl({
            id: hit?.goodreads_id,
            isbn: hit?.isbn,
            title: book.title,
            author: book.author,
          });
      }
    }

    // Cover.
    const orbitCover = orbitCoverInfo(detail);
    const pin = coverFor(book, pins);
    const save = (cover) => saveOrbitCover(cover, { root, api, fetchImpl });
    let done = false;
    if (orbitCover?.custom) {
      const rel = await save(orbitCover);
      if (rel) {
        useFile(book, rel, COVER_SOURCES.custom);
        done = true;
      }
    }
    if (!done && pin) {
      useUrl(book, pin, COVER_SOURCES.chosen);
      done = true;
    }
    if (!done && orbitCover && orbitCover.height >= HIGH_RES_HEIGHT) {
      const rel = await save(orbitCover);
      if (rel) {
        useFile(book, rel, COVER_SOURCES.bookorbit);
        done = true;
      }
    }
    if (!done && (book.cover_url || book.cover_file)) {
      // A BookOrbit cover the book no longer has in BookOrbit is redone.
      const stale =
        book.cover_file &&
        String(book.cover_source || "").startsWith("bookorbit") &&
        detail &&
        !book.cover_file.includes(`/${orbitCover?.id}-${orbitCover?.version}.`);
      done = !stale;
    }
    if (!done) {
      const hit = await lookup();
      if (hit?.url) {
        useUrl(book, hit.url, COVER_SOURCES.openLibrary);
        done = true;
      }
    }
    if (!done && orbitCover) {
      const rel = await save(orbitCover);
      if (rel) useFile(book, rel, COVER_SOURCES.bookorbit);
    }

    if (book.page_count == null) {
      const pages = Number(detail?.pageCount) || (found && found.page_count);
      if (Number.isInteger(pages) && pages > 0) book.page_count = pages;
    }

    // Synopsis and details.
    setSeries(book, detail);
    if (!book.genre?.length) {
      const genre = genresOf(detail || {});
      if (genre.length) book.genre = genre;
    }
    if (!book.synopsis || book.synopsis_source)
      setSynopsis(book, cleanSynopsis(detail?.description), SYNOPSIS_SOURCES.orbit);
    await fillDetails(book, { lookup, spend, fetchImpl, today });

    if (JSON.stringify(book) !== before) changed.push(book);
  }

  return changed;
}

// Deletes saved BookOrbit covers that no book uses any more.
export async function pruneOrbitCovers(books, root) {
  let files;
  try {
    files = await readdir(path.join(root, COVER_DIR));
  } catch {
    return [];
  }
  const used = new Set(books.map((b) => b?.cover_file).filter(Boolean));
  const removed = [];
  for (const name of files) {
    const rel = `${COVER_DIR}/${name}`;
    if (!used.has(rel)) {
      await rm(path.join(root, rel), { force: true });
      removed.push(rel);
    }
  }
  return removed;
}
