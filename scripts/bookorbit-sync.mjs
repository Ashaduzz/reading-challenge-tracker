// Adds books from a BookOrbit library to books.json.
//
// Only two kinds of BookOrbit books are copied over:
//   - books marked "read": added as read, with the finish date and your rating
//   - books marked "reading" or "rereading": added as currently reading
//     (no rating and no progress)
// A book's rating alone never adds it, so books you rated but never started
// stay off the site.
//
// A book listed in covers.json always gets the cover chosen there (see
// cover-overrides.mjs); otherwise a new book gets a cover looked up online.
//
// The sync only adds. Books already in books.json are left as they are, with
// these exceptions:
//   - a "currently reading" book that BookOrbit now says is read is moved to
//     read, with BookOrbit's finish date and your rating
//   - a book this sync added earlier follows BookOrbit's status, dates and
//     rating, so a date fixed in BookOrbit is fixed on the site too
//   - a "currently reading" book that this sync added earlier is removed if
//     BookOrbit no longer has it as reading or read (you stopped or reset it)
//
// Usage (from the repository root):
//   BOOKORBIT_API_KEY=... node scripts/bookorbit-sync.mjs [--dry-run]
//
// Environment:
//   BOOKORBIT_API_KEY   personal API key from BookOrbit (required)
//   BOOKORBIT_URL       defaults to https://books.ashadsbooks.site
//   BOOKORBIT_TIMEZONE  time zone for finish dates, defaults to America/Edmonton

import { appendFile, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { applyCoverOverrides, loadCoverOverrides } from "./cover-overrides.mjs";

export const SOURCE_TAG = "bookorbit";
const READ_STATUSES = new Set(["read"]);
const READING_STATUSES = new Set(["reading", "rereading"]);
const PAGE_SIZE = 100;
const MAX_PAGES = 200;

// ---------------------------------------------------------------- matching

function normalize(text) {
  return String(text || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// Title forms used for matching. "Mistborn: The Final Empire" has the full
// title, the part after the colon ("final empire") and the part before it
// ("mistborn"). The part before a colon is only compared with another book's
// full title or subtitle, so two different "Mistborn: ..." books don't match.
export function titleForms(title) {
  const clean = (t) => normalize(t).replace(/^(the|a|an) /, "");
  const text = String(title || "").replace(/\(.*?\)/g, "");
  const colon = text.indexOf(":");
  const strong = new Set([clean(text)]);
  const weak = new Set();
  if (colon !== -1) {
    strong.add(clean(text.slice(colon + 1)));
    weak.add(clean(text.slice(0, colon)));
  }
  strong.delete("");
  weak.delete("");
  return { strong, all: new Set([...strong, ...weak]) };
}

export function authorKey(author) {
  const first = String(author || "").split(/,|&| and /)[0];
  const words = normalize(first).split(" ").filter(Boolean);
  return words[words.length - 1] || "";
}

export function sameBook(a, b) {
  const authorA = authorKey(a.author);
  const authorB = authorKey(b.author);
  if (authorA && authorB && authorA !== authorB) return false;
  const formsA = titleForms(a.title);
  const formsB = titleForms(b.title);
  return (
    [...formsA.strong].some((t) => formsB.all.has(t)) ||
    [...formsB.strong].some((t) => formsA.all.has(t))
  );
}

// ----------------------------------------------------- BookOrbit -> site

function readStatusOf(item) {
  const rs = item?.readStatus;
  if (!rs) return { status: null };
  if (typeof rs === "string") return { status: rs };
  return {
    status: rs.status ?? null,
    startedAt: rs.startedAt ?? null,
    finishedAt: rs.finishedAt ?? null,
  };
}

export function toLocalDate(value, timeZone = "America/Edmonton") {
  if (!value) return null;
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  // BookOrbit stores a date picked in its UI as midnight UTC. That is the
  // calendar date itself, not a moment to shift into the local time zone.
  const midnight = text.match(/^(\d{4}-\d{2}-\d{2})T00:00(:00(\.0+)?)?Z$/);
  if (midnight) return midnight[1];
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return null;
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function authorsOf(item) {
  const list = Array.isArray(item.authors) ? item.authors : [];
  return list
    .map((a) => (typeof a === "string" ? a : a?.name))
    .filter((name) => name && name.trim())
    .join(", ");
}

// BookOrbit's genre lists are long and noisy (A Christmas Carol is tagged
// "Fantasy" first), so pick one genre from the site's own short list, based
// on the tags that are specific enough to trust.
const GENRE_RULES = [
  [
    "Nonfiction",
    ["biography", "memoir", "autobiography", "biographies & memoirs"],
  ],
  [
    "Fantasy",
    [
      "high fantasy",
      "epic fantasy",
      "urban fantasy",
      "paranormal fantasy",
      "magic",
      "fairy tales, myths & fables",
    ],
  ],
  [
    "Science Fiction",
    ["science fiction", "space opera", "dystopia", "time travel"],
  ],
  ["Classics", ["classics", "classic literature", "modern classics"]],
  ["Historical Fiction", ["historical fiction", "medieval"]],
  ["Literary Fiction", ["literary fiction", "literary"]],
  ["Fantasy", ["fantasy"]],
  ["Poetry", ["poetry"]],
  ["Mystery", ["mystery", "mysteries & thrillers"]],
];

export function genresOf(item) {
  const tags = new Set(
    (Array.isArray(item.genres) ? item.genres : [])
      .map((g) => (typeof g === "string" ? g : g?.name))
      .filter(Boolean)
      .map((g) => g.trim().toLowerCase())
  );
  for (const [genre, markers] of GENRE_RULES) {
    if (markers.some((m) => tags.has(m))) return [genre];
  }
  return tags.size ? ["Fiction"] : [];
}

function ratingOf(item) {
  const value = Number(item.ratingExact ?? item.rating);
  if (!Number.isFinite(value) || value <= 0 || value > 5) return null;
  return value;
}

// Turns one BookOrbit book into a books.json entry, or null when the book
// should not be on the site (unread, want to read, on hold, abandoned...).
export function toSiteBook(item, { today, timeZone } = {}) {
  if (!item || !item.title) return null;
  const rs = readStatusOf(item);
  const status = String(rs.status || "").toLowerCase();
  const isRead = READ_STATUSES.has(status);
  const isReading = READING_STATUSES.has(status);
  if (!isRead && !isReading) return null;

  const book = {
    title: String(item.title).trim(),
    author: authorsOf(item) || "Unknown",
    status: isRead ? "read" : "reading",
  };
  const started = toLocalDate(rs.startedAt, timeZone);
  if (started) book.date_started = started;
  if (isRead) {
    book.date_finished = toLocalDate(rs.finishedAt, timeZone) || today;
    const rating = ratingOf(item);
    if (rating != null) book.rating = rating;
  } else if (!book.date_started) {
    book.date_started = today;
  }
  const genre = genresOf(item);
  if (genre.length) book.genre = genre;
  const pages = Number(item.pageCount);
  if (Number.isInteger(pages) && pages > 0) book.page_count = pages;
  book.source = SOURCE_TAG;
  return book;
}

// ------------------------------------------------------------------ merge

// Copies BookOrbit's status, dates and rating onto a book this sync added
// earlier, so fixing a date in BookOrbit fixes it on the site too. Returns
// true when something changed. Genre, cover and page count are kept.
function refreshSynced(book, orbit) {
  const before = JSON.stringify(book);
  for (const key of ["status", "date_started", "date_finished", "rating"]) {
    if (orbit[key] == null) delete book[key];
    else book[key] = orbit[key];
  }
  return JSON.stringify(book) !== before;
}

// Returns { books, added, finished, updated, removed } without changing the
// input. Books you added by hand are only ever moved from reading to read.
export function mergeBooks(siteBooks, orbitBooks) {
  const books = siteBooks.map((b) => ({ ...b }));
  const added = [];
  const finished = [];
  const updated = [];
  const removed = [];

  const isSiteReading = (b) =>
    ["reading", "currently reading"].includes(
      String(b.status || "").toLowerCase()
    );

  for (const orbit of orbitBooks) {
    const matches = books.filter((b) => sameBook(b, orbit));
    const synced = matches.find((b) => b.source === SOURCE_TAG);
    if (synced) {
      if (refreshSynced(synced, orbit)) updated.push(synced);
      continue;
    }
    if (orbit.status === "read") {
      if (matches.some((b) => !isSiteReading(b))) continue; // already read
      const reading = matches.find(isSiteReading);
      if (reading) {
        reading.status = "read";
        reading.date_finished = orbit.date_finished;
        if (!reading.date_started && orbit.date_started)
          reading.date_started = orbit.date_started;
        if (orbit.rating != null) reading.rating = orbit.rating;
        finished.push(reading);
        continue;
      }
    } else if (matches.length) {
      continue; // already on the site as reading or read
    }
    const entry = { ...orbit };
    books.push(entry);
    added.push(entry);
  }

  // Drop "currently reading" books this sync added that BookOrbit no longer
  // lists as reading or read. Hand-added books are never removed.
  const kept = books.filter((b) => {
    if (b.source !== SOURCE_TAG || !isSiteReading(b)) return true;
    const stillThere = orbitBooks.some((o) => sameBook(o, b));
    if (!stillThere) removed.push(b);
    return stillThere;
  });

  return { books: kept, added, finished, updated, removed };
}

// Same layout as Prettier: short lists of strings stay on one line.
export function formatJson(data) {
  return `${JSON.stringify(data, null, 2).replace(
    /\[\s*("(?:[^"\\]|\\.)*"(?:,\s*"(?:[^"\\]|\\.)*")*)\s*\]/g,
    (_, list) => `[${list.split(/,\s*(?=")/).join(", ")}]`
  )}\n`;
}

// ------------------------------------------------------------- BookOrbit API

export async function fetchAllBooks(baseUrl, apiKey, fetchImpl = fetch) {
  const items = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const res = await fetchImpl(`${baseUrl}/api/v1/books/query`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-Api-Key": apiKey,
      },
      body: JSON.stringify({
        sort: [{ field: "title", dir: "asc" }],
        pagination: { page, size: PAGE_SIZE },
      }),
    });
    if (res.status === 401 || res.status === 403) {
      throw new Error(
        `BookOrbit refused the API key (HTTP ${res.status}). Check that API keys are allowed and the key in the BOOKORBIT_API_KEY secret is current.`
      );
    }
    if (!res.ok)
      throw new Error(`BookOrbit book list failed: HTTP ${res.status}`);
    const body = await res.json();
    const pageItems = Array.isArray(body) ? body : body.items || [];
    items.push(...pageItems);
    const totalPages = Number(body.totalPages);
    if (
      pageItems.length < PAGE_SIZE ||
      body.hasMore === false ||
      (Number.isFinite(totalPages) && page + 1 >= totalPages)
    )
      break;
  }
  return items;
}

async function findCover(book) {
  try {
    const require = createRequire(import.meta.url);
    const { fetchCoverUrl } = require("../server/scraper.js");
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

// ------------------------------------------------------------------- main

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const apiKey = (process.env.BOOKORBIT_API_KEY || "").trim();
  const baseUrl = (
    process.env.BOOKORBIT_URL || "https://books.ashadsbooks.site"
  ).replace(/\/+$/, "");
  const timeZone = process.env.BOOKORBIT_TIMEZONE || "America/Edmonton";
  if (!apiKey) {
    console.error("BOOKORBIT_API_KEY is not set.");
    process.exit(1);
  }

  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const file = path.join(root, "books.json");
  const raw = JSON.parse(await readFile(file, "utf8"));
  const siteBooks = Array.isArray(raw.books) ? raw.books : [];

  const items = await fetchAllBooks(baseUrl, apiKey);
  if (items.length && !items.some((i) => i && i.readStatus !== undefined)) {
    throw new Error(
      "BookOrbit returned books without a reading status, so its API may have changed. Nothing was updated."
    );
  }
  const today = toLocalDate(new Date().toISOString(), timeZone);
  const orbitBooks = items
    .map((item) => toSiteBook(item, { today, timeZone }))
    .filter(Boolean);
  console.log(
    `BookOrbit: ${items.length} books, ${orbitBooks.filter((b) => b.status === "read").length} read, ${orbitBooks.filter((b) => b.status === "reading").length} currently reading.`
  );

  const result = mergeBooks(siteBooks, orbitBooks);
  // Covers chosen in covers.json win, for new and existing books alike.
  const covered = applyCoverOverrides(
    result.books,
    await loadCoverOverrides(root)
  );
  for (const book of result.added) {
    if (book.cover_url) continue;
    const cover = await findCover(book);
    if (cover?.url) {
      // Open Library's large size matches the rest of the list.
      book.cover_url = cover.url.replace(
        /(covers\.openlibrary\.org\/.*)-M\.jpg$/,
        "$1-L.jpg"
      );
      if (book.page_count == null && cover.page_count)
        book.page_count = cover.page_count;
    }
  }

  const line = (b) => `  - ${b.title} by ${b.author}`;
  if (result.added.length)
    console.log(`Added:\n${result.added.map(line).join("\n")}`);
  if (result.finished.length)
    console.log(`Moved to read:\n${result.finished.map(line).join("\n")}`);
  if (result.updated.length)
    console.log(
      `Updated from BookOrbit:\n${result.updated.map(line).join("\n")}`
    );
  if (result.removed.length)
    console.log(
      `Removed from currently reading:\n${result.removed.map(line).join("\n")}`
    );
  if (covered.length)
    console.log(`Cover set from covers.json:\n${covered.map(line).join("\n")}`);

  const changed =
    result.added.length +
      result.finished.length +
      result.updated.length +
      result.removed.length +
      covered.length >
    0;
  if (!changed) console.log("books.json is already up to date.");
  if (changed && !dryRun) {
    raw.books = result.books;
    await writeFile(file, formatJson(raw));
    console.log("books.json updated.");
  }
  if (process.env.GITHUB_OUTPUT) {
    await appendFile(
      process.env.GITHUB_OUTPUT,
      `changed=${changed && !dryRun}\n`
    );
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  });
}
