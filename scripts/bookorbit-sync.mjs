// Brings a BookOrbit library into books.json.
//
// Only two kinds of BookOrbit books are copied over:
//   - books marked "read": added as read, with the finish date and your rating
//   - books marked "reading" or "rereading": added as currently reading
//     (no rating and no progress)
// A book's rating alone never adds it, so books you rated but never started
// stay off the site.
//
// What you edit in BookOrbit shows on the site:
//   - status, start and finish dates and your rating (half stars included)
//     follow BookOrbit for every book it has as read or reading, including
//     books first added to books.json by hand. A value BookOrbit doesn't have
//     never wipes one typed into books.json, and a read book is never turned
//     back into "currently reading".
//   - your BookOrbit personal review becomes the book's review on the site
//     when books.json has "publish_bookorbit_reviews": true. A review typed
//     into books.json by hand is never replaced.
//   - a cover you set in BookOrbit wins over every other cover.
//
// Rereads: BookOrbit's reading history has one entry per finished attempt. The
// earliest one with a finish date is the book's own entry, so a reread never
// moves it. Every later one goes in the book's "rereads" list, and the site
// shows each as a book of its own, tagged "Reread" (the owner editor can hide
// any of them). An attempt changed or deleted in BookOrbit changes here too;
// one typed into books.json by hand (no bookorbit_read_id) is kept. A reread
// still being read isn't shown until it is finished.
//
// Every book also gets its best cover, a Goodreads link, a synopsis, its
// series and any missing genre or page count (book-extras.mjs). Books typed
// into the owner editor get them too: what is found for those goes in
// books.json's "added_details" list, because this sync never writes
// site-settings.json.
//
// Other rules:
//   - a "currently reading" book that this sync added is removed if BookOrbit
//     no longer has it as reading or read (you stopped or reset it)
//   - books listed under "hidden" (in books.json or site-settings.json, which
//     the owner editor writes) are never added
//   - fields BookOrbit doesn't know about (reread, genre...) are kept
//
// Up next: books marked "want to read" in BookOrbit fill books.json's
// "up_next" list (newest added first, at most UP_NEXT_LIMIT), which the site
// shows as a short to-read shelf. BookOrbit is the only source for this list,
// so it is rebuilt on every run; hidden books and books already on the site
// are left out.
//
// Usage (from the repository root):
//   BOOKORBIT_API_KEY=... node scripts/bookorbit-sync.mjs [--dry-run]
//
// Environment:
//   BOOKORBIT_API_KEY   personal API key from BookOrbit (required)
//   BOOKORBIT_URL       defaults to https://books.ashadsbooks.site
//   BOOKORBIT_TIMEZONE  time zone for finish dates, defaults to America/Edmonton

import { appendFile, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { enrichBooks, pruneOrbitCovers } from "./book-extras.mjs";
import { cleanSettings } from "./site-settings.mjs";
import { loadCoverOverrides } from "./cover-overrides.mjs";

export const SOURCE_TAG = "bookorbit";
const READ_STATUSES = new Set(["read"]);
const READING_STATUSES = new Set(["reading", "rereading"]);
const WANT_STATUSES = new Set(["want_to_read"]);
export const UP_NEXT_LIMIT = 24;
const PAGE_SIZE = 100;
const MAX_PAGES = 200;
const DETAIL_CONCURRENCY = 4;
const REVIEW_LIMIT = 4000;

// Values toSiteBook had to guess (a finish date of "today" when BookOrbit has
// none). A guess is fine for a new book but never replaces a real value.
const guessed = new WeakMap();
export const isGuessed = (book, key) => guessed.get(book)?.has(key) ?? false;
// "Title: Subtitle" of a BookOrbit book, also used for matching, so
// BookOrbit's "Mistborn" with subtitle "The Final Empire" finds the site's
// "The Final Empire".
const fullTitles = new WeakMap();
// BookOrbit books that were finished at least once, even if they are being
// read again now.
const finishedBefore = new WeakSet();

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

// Stricter: the full titles (or the parts after a colon) must be the same.
// "Mistborn" and "Mistborn: Secret History" are sameBook, so the sync never
// adds one as a copy of the other, but they are not closeBook, so it never
// copies one's dates onto the other either.
export function closeBook(a, b) {
  const authorA = authorKey(a.author);
  const authorB = authorKey(b.author);
  if (authorA && authorB && authorA !== authorB) return false;
  const strongB = titleForms(b.title).strong;
  return [...titleForms(a.title).strong].some((t) => strongB.has(t));
}

// Books listed under "hidden" in books.json never appear on the site, even
// if BookOrbit has them as read or reading.
export function hiddenList(raw) {
  return (Array.isArray(raw?.hidden) ? raw.hidden : []).filter(
    (h) => h && typeof h.title === "string" && h.title.trim()
  );
}

export function isHidden(book, hidden) {
  return hidden.some((h) => sameBook(h, book));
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

// Works for a book and for one read in the reading history.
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
  const guesses = new Set();
  const started = toLocalDate(rs.startedAt, timeZone);
  if (started) book.date_started = started;
  if (isRead) {
    book.date_finished = toLocalDate(rs.finishedAt, timeZone);
    if (!book.date_finished) {
      book.date_finished = today;
      guesses.add("date_finished");
    }
    const rating = ratingOf(item);
    if (rating != null) book.rating = rating;
  } else if (!book.date_started) {
    book.date_started = today;
    guesses.add("date_started");
  }
  if (guesses.size) guessed.set(book, guesses);
  const genre = genresOf(item);
  if (genre.length) book.genre = genre;
  const pages = Number(item.pageCount);
  if (Number.isInteger(pages) && pages > 0) book.page_count = pages;
  book.source = SOURCE_TAG;
  if (Number.isInteger(item.id)) book.bookorbit_id = item.id;
  const subtitle = String(item.subtitle || "").trim();
  if (subtitle) fullTitles.set(book, `${book.title}: ${subtitle}`);
  return book;
}

// Puts BookOrbit's reading history (fetchReadingHistory) onto the books from
// toSiteBook, in place: the earliest dated read becomes the book's own dates,
// later ones its rereads. Reads without a finish date can't be placed on the
// site, so they are left out.
export function applyHistory(orbitBooks, history, { timeZone } = {}) {
  const byBook = new Map();
  for (const read of history) {
    if (!read || (read.outcome && read.outcome !== "completed") || !Number.isInteger(read.bookId)) continue;
    if (!byBook.has(read.bookId)) byBook.set(read.bookId, []);
    byBook.get(read.bookId).push(read);
  }
  for (const book of orbitBooks) {
    const reads = byBook.get(book.bookorbit_id);
    if (!reads) continue;
    finishedBefore.add(book);
    const dated = reads
      .map((read) => ({
        id: read.id,
        started: toLocalDate(read.startedOn, timeZone),
        finished: toLocalDate(read.endedOn, timeZone),
        rating: ratingOf(read),
      }))
      .filter((r) => r.finished)
      .sort((a, b) => a.finished.localeCompare(b.finished) || a.id - b.id);
    if (!dated.length) continue;

    const [first, ...later] = dated;
    // With one finished read the book's own rating is that read's rating.
    const rating = book.status === "read" && !later.length ? book.rating : (first.rating ?? book.rating);
    book.status = "read";
    book.date_finished = first.finished;
    if (first.started) book.date_started = first.started;
    else delete book.date_started;
    if (rating != null) book.rating = rating;
    guessed.delete(book);
    book.rereads = later.map((r) => ({
      ...(r.started ? { date_started: r.started } : {}),
      date_finished: r.finished,
      ...(r.rating != null ? { rating: r.rating } : {}),
      ...(Number.isInteger(r.id) ? { bookorbit_read_id: r.id } : {}),
    }));
  }
  return orbitBooks;
}

// Your BookOrbit personal review, as plain text, or null.
export function reviewOf(detail) {
  const text = String(detail?.personalNote ?? "").trim();
  return text ? text.slice(0, REVIEW_LIMIT) : null;
}

// What book-extras.mjs finds for a book, as opposed to what you typed.
const DETAIL_KEYS = [
  "genre", "page_count", "bookorbit_id", "series", "series_number", "cover_url", "cover_file", "cover_source",
  "goodreads_url", "synopsis", "synopsis_source", "details_checked",
];

// One entry for each book typed into the owner editor that isn't in
// books.json as well, with the details found for it so far.
export function addedDetailsFrom(addedBooks, { siteBooks = [], previous = [] } = {}) {
  return addedBooks
    .filter((b) => !siteBooks.some((s) => sameBook(s, b)))
    .map(({ title, author }) => {
      const entry = { title, author };
      const before = previous.find((p) => p?.title === title && p.author === author);
      for (const key of DETAIL_KEYS) if (before?.[key] != null) entry[key] = before[key];
      return entry;
    });
}

// Are two lists of entries the same? These lists are put together again on
// every run, so the order of an entry's fields says nothing.
export function sameBooks(a, b) {
  const plain = (list) => JSON.stringify(list.map((book) => Object.entries(book).sort(([x], [y]) => (x < y ? -1 : 1))));
  return plain(a) === plain(b);
}

// The "want to read" books for the Up next shelf, newest added first (title
// order when BookOrbit gives no date). Leaves out hidden books and books the
// site already has. Each entry keeps the cover and Goodreads link the same
// book had in the previous list, so nothing is looked up twice.
export function upNextFrom(items, { siteBooks = [], hidden = [], previous = [], limit = UP_NEXT_LIMIT } = {}) {
  const added = (item) => {
    const time = Date.parse(item.addedAt ?? item.createdAt ?? "");
    return Number.isFinite(time) ? time : 0;
  };
  const wanted = items
    .filter((item) => item?.title && WANT_STATUSES.has(String(readStatusOf(item).status || "").toLowerCase()))
    .sort((a, b) => added(b) - added(a) || String(a.title).localeCompare(String(b.title)));
  const list = [];
  for (const item of wanted) {
    if (list.length >= limit) break;
    const book = { title: String(item.title).trim(), author: authorsOf(item) || "Unknown" };
    if (isHidden(book, hidden) || siteBooks.some((b) => sameBook(b, book))) continue;
    if (list.some((b) => sameBook(b, book))) continue;
    const genre = genresOf(item);
    if (genre.length) book.genre = genre;
    const pages = Number(item.pageCount);
    if (Number.isInteger(pages) && pages > 0) book.page_count = pages;
    if (Number.isInteger(item.id)) book.bookorbit_id = item.id;
    const before = previous.find(
      (p) => (p.bookorbit_id != null && p.bookorbit_id === book.bookorbit_id) || closeBook(p, book)
    );
    for (const key of DETAIL_KEYS)
      if (before?.[key] && !book[key]) book[key] = before[key];
    list.push(book);
  }
  return list;
}

// ------------------------------------------------------------------ merge

const isSiteReading = (b) =>
  ["reading", "currently reading"].includes(String(b.status || "").toLowerCase());

// Is this site book the BookOrbit book? Linked books match by BookOrbit ID.
// Loose matching (sameBook) is enough to not add a book twice; changing a
// book needs a close match.
function sameOrbitBook(site, orbit, close = false) {
  if (site.bookorbit_id != null && site.bookorbit_id === orbit.bookorbit_id)
    return true;
  const match = close ? closeBook : sameBook;
  return [orbit.title, fullTitles.get(orbit)]
    .filter(Boolean)
    .some((title) => match(site, { title, author: orbit.author }));
}

// The review from BookOrbit replaces one it put there before, but never one
// typed into books.json. orbit.review is only set when the review is known.
function applyReview(book, orbit) {
  if (!("review" in orbit)) return;
  if (orbit.review) {
    if (!book.review || book.review_source === SOURCE_TAG) {
      book.review = orbit.review;
      book.review_source = SOURCE_TAG;
    }
  } else if (book.review_source === SOURCE_TAG) {
    delete book.review;
    delete book.review_source;
  }
}

// The rereads list follows BookOrbit's reading history; rereads typed into
// books.json stay. orbit.rereads is only set when the history is known.
function applyRereads(book, orbit, finishedWas) {
  if (!("rereads" in orbit)) return;
  const typed = (Array.isArray(book.rereads) ? book.rereads : []).filter(
    (r) => r && r.bookorbit_read_id == null && !orbit.rereads.some((o) => o.date_finished === r.date_finished)
  );
  const rereads = [...typed, ...orbit.rereads].sort((a, b) =>
    String(a.date_finished).localeCompare(String(b.date_finished))
  );
  if (rereads.length) book.rereads = rereads;
  else delete book.rereads;
  // An earlier read was added in BookOrbit: the read marked "reread" here is
  // now in the list, so the mark no longer belongs to the book's own entry.
  if (book.reread && book.date_finished !== finishedWas && rereads.some((r) => r.date_finished === finishedWas))
    delete book.reread;
}

// A book this sync added follows BookOrbit's status, dates and rating, so
// fixing a date in BookOrbit fixes it on the site too. Genre, cover and page
// count are kept. Starting a reread leaves the finished read as it is.
function refreshSynced(book, orbit) {
  if (orbit.status === "reading" && !isSiteReading(book) && finishedBefore.has(orbit)) return;
  for (const key of ["status", "date_started", "date_finished", "rating"]) {
    if (orbit[key] == null) delete book[key];
    else if (!(isGuessed(orbit, key) && book[key])) book[key] = orbit[key];
  }
}

// A book added by hand takes BookOrbit's real values and keeps its own where
// BookOrbit has none. It can move from reading to read, never back.
function refreshHandAdded(book, orbit) {
  const real = (key) => orbit[key] != null && !isGuessed(orbit, key);
  if (orbit.status === "read") {
    if (isSiteReading(book)) {
      book.status = "read";
      if (!book.date_finished) book.date_finished = orbit.date_finished;
    }
    for (const key of ["date_started", "date_finished", "rating"])
      if (real(key)) book[key] = orbit[key];
    if (book.date_started && book.date_finished < book.date_started)
      delete book.date_started;
  } else if (isSiteReading(book) && real("date_started")) {
    book.date_started = orbit.date_started;
  }
}

// Returns { books, added, finished, updated, removed } without changing the
// input.
export function mergeBooks(siteBooks, orbitBooks) {
  const books = siteBooks.map((b) => ({ ...b }));
  const added = [];
  const finished = [];
  const updated = [];
  const removed = [];

  for (const orbit of orbitBooks) {
    const loose = books.filter((b) => sameOrbitBook(b, orbit));
    const matches = loose.filter((b) => sameOrbitBook(b, orbit, true));
    // Only a loose match ("Mistborn" and "Mistborn: Secret History"): leave
    // it alone rather than add a copy or change the wrong book.
    if (loose.length && !matches.length) continue;
    // With two entries for one book (a reread), BookOrbit's latest read
    // belongs to the newest one.
    const target =
      matches.find((b) => b.source === SOURCE_TAG) ||
      matches.find(isSiteReading) ||
      [...matches].sort((a, b) =>
        String(b.date_finished || "").localeCompare(String(a.date_finished || ""))
      )[0];
    if (!target) {
      const entry = { ...orbit };
      delete entry.review;
      if (!entry.rereads?.length) delete entry.rereads;
      applyReview(entry, orbit);
      books.push(entry);
      added.push(entry);
      continue;
    }
    const before = JSON.stringify(target);
    const wasReading = isSiteReading(target);
    const finishedWas = target.date_finished;
    if (target.source === SOURCE_TAG) refreshSynced(target, orbit);
    else refreshHandAdded(target, orbit);
    if (orbit.bookorbit_id != null) target.bookorbit_id = orbit.bookorbit_id;
    applyRereads(target, orbit, finishedWas);
    applyReview(target, orbit);
    if (wasReading && !isSiteReading(target)) finished.push(target);
    else if (JSON.stringify(target) !== before) updated.push(target);
  }

  // Drop "currently reading" books this sync added that BookOrbit no longer
  // lists as reading or read. Hand-added books are never removed.
  const kept = books.filter((b) => {
    if (b.source !== SOURCE_TAG || !isSiteReading(b)) return true;
    const stillThere = orbitBooks.some((o) => sameOrbitBook(b, o));
    if (!stillThere) removed.push(b);
    return stillThere;
  });

  return { books: kept, added, finished, updated, removed };
}

// Links books.json entries that BookOrbit has under another status (unread,
// on hold...) to their BookOrbit book, so they still get its cover and
// Goodreads ID. Returns the books it linked.
export function linkOtherBooks(books, items) {
  const linked = [];
  for (const book of books) {
    if (!book || book.bookorbit_id != null || !book.title) continue;
    const match = items.find(
      (i) =>
        Number.isInteger(i?.id) &&
        i.title &&
        [i.title, i.subtitle ? `${i.title}: ${i.subtitle}` : null]
          .filter(Boolean)
          .some((title) => closeBook(book, { title, author: authorsOf(i) }))
    );
    if (match) {
      book.bookorbit_id = match.id;
      linked.push(book);
    }
  }
  return linked;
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

// Full details (Goodreads ID, cover, personal review...) for some books.
// Returns a Map of BookOrbit ID to details; a book that fails is left out.
export async function fetchDetails(baseUrl, apiKey, ids, fetchImpl = fetch) {
  const details = new Map();
  const queue = [...new Set(ids)].filter((id) => Number.isInteger(id));
  let failures = 0;
  await Promise.all(
    Array.from({ length: DETAIL_CONCURRENCY }, async () => {
      while (queue.length) {
        const id = queue.shift();
        try {
          const res = await fetchImpl(`${baseUrl}/api/v1/books/${id}`, {
            headers: { Accept: "application/json", "X-Api-Key": apiKey },
            signal: AbortSignal.timeout(20000),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const detail = await res.json();
          if (detail && detail.id === id) details.set(id, detail);
        } catch {
          failures += 1;
        }
      }
    })
  );
  if (failures) console.warn(`Could not read details for ${failures} BookOrbit books; they keep what they have.`);
  return details;
}

// Every finished read BookOrbit has a record of, rereads included: one item
// per attempt, each with its own dates, rating and read number.
export async function fetchReadingHistory(baseUrl, apiKey, fetchImpl = fetch) {
  const reads = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const query = new URLSearchParams({
      outcomes: "completed",
      sort: "oldest",
      offset: String(reads.length),
      limit: String(PAGE_SIZE),
    });
    const res = await fetchImpl(`${baseUrl}/api/v1/reading-history?${query}`, {
      headers: { Accept: "application/json", "X-Api-Key": apiKey },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error(`BookOrbit reading history failed: HTTP ${res.status}`);
    const body = await res.json();
    if (!Array.isArray(body?.items)) throw new Error("BookOrbit's reading history has an unknown shape.");
    reads.push(...body.items);
    if (body.items.length < PAGE_SIZE || reads.length >= Number(body.total ?? Infinity)) break;
  }
  return reads;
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
  // Hidden books: books.json's list and the owner editor's (site-settings.json).
  let editorHidden = [];
  let editorBooks = [];
  try {
    const { settings } = cleanSettings(JSON.parse(await readFile(path.join(root, "site-settings.json"), "utf8")));
    editorHidden = settings.hidden;
    editorBooks = settings.added_books;
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
  }
  const hidden = [...hiddenList(raw), ...editorHidden];
  const orbitBooks = items
    .map((item) => toSiteBook(item, { today, timeZone }))
    .filter((b) => b && !isHidden(b, hidden));
  // If the history can't be read, stop here: without it a reread would
  // replace the dates of the original read.
  applyHistory(orbitBooks, await fetchReadingHistory(baseUrl, apiKey), { timeZone });
  console.log(
    `BookOrbit: ${items.length} books, ${orbitBooks.filter((b) => b.status === "read").length} read, ${orbitBooks.filter((b) => b.status === "reading").length} currently reading.`
  );

  // Details for every book that is or will be on the site.
  const siteIds = siteBooks.map((b) => b.bookorbit_id).filter((id) => id != null);
  const preLinked = siteBooks.map((b) => ({ ...b }));
  linkOtherBooks(preLinked, items);
  const previousUpNext = Array.isArray(raw.up_next) ? raw.up_next : [];
  const upNext = upNextFrom(items, {
    siteBooks: [...siteBooks, ...orbitBooks],
    hidden,
    previous: previousUpNext,
  });
  const previousAdded = Array.isArray(raw.added_details) ? raw.added_details : [];
  const addedDetails = addedDetailsFrom(editorBooks, {
    siteBooks: [...siteBooks, ...orbitBooks],
    previous: previousAdded,
  });
  linkOtherBooks(addedDetails, items);
  const details = await fetchDetails(baseUrl, apiKey, [
    ...addedDetails.map((b) => b.bookorbit_id),
    ...orbitBooks.map((b) => b.bookorbit_id),
    ...siteIds,
    ...preLinked.map((b) => b.bookorbit_id),
    ...upNext.map((b) => b.bookorbit_id),
  ]);
  const publishReviews = raw.publish_bookorbit_reviews === true;
  for (const book of orbitBooks) {
    const detail = details.get(book.bookorbit_id);
    if (detail) book.review = publishReviews ? reviewOf(detail) : null;
  }

  const result = mergeBooks(siteBooks, orbitBooks);
  const linked = linkOtherBooks(result.books, items);
  const everyBook = [...result.books, ...upNext, ...addedDetails];
  const extras = await enrichBooks(everyBook, {
    today,
    details,
    pins: await loadCoverOverrides(root),
    root,
    api: dryRun ? null : { baseUrl, apiKey },
  });
  const pruned = dryRun ? [] : await pruneOrbitCovers(everyBook, root);
  const upNextChanged = !sameBooks(upNext, previousUpNext);
  const addedChanged = !sameBooks(addedDetails, previousAdded);

  const line = (b) => `  - ${b.title} by ${b.author}`;
  const original = new Map(siteBooks.map((b) => [`${b.title}|${b.author}`, b]));
  const changes = (b) => {
    const old = original.get(`${b.title}|${b.author}`) || {};
    const parts = ["status", "date_started", "date_finished", "rating"]
      .filter((k) => old[k] !== b[k])
      .map((k) => `${k} ${old[k] ?? "-"} -> ${b[k] ?? "-"}`);
    if (old.review !== b.review) parts.push("review");
    if (JSON.stringify(old.rereads) !== JSON.stringify(b.rereads))
      parts.push(`rereads finished ${(b.rereads || []).map((r) => r.date_finished).join(", ") || "-"}`);
    return parts.length ? `${line(b)}: ${parts.join(", ")}` : null;
  };
  if (result.added.length)
    console.log(`Added:\n${result.added.map(line).join("\n")}`);
  const edits = [...result.finished, ...result.updated].map(changes).filter(Boolean);
  if (edits.length) console.log(`Changed from BookOrbit:\n${edits.join("\n")}`);
  if (result.removed.length)
    console.log(
      `Removed from currently reading:\n${result.removed.map(line).join("\n")}`
    );
  if (extras.length)
    console.log(
      `New cover, link, synopsis or details:\n${extras.map((b) => `${line(b)} (cover: ${b.cover_source || "none"}, synopsis: ${b.synopsis ? b.synopsis_source || "typed by hand" : "none"})`).join("\n")}`
    );
  if (pruned.length) console.log(`Deleted unused covers: ${pruned.join(", ")}`);
  if (upNextChanged)
    console.log(`Up next (${upNext.length}):\n${upNext.map(line).join("\n") || "  (none)"}`);

  const changed =
    result.added.length +
      result.finished.length +
      result.updated.length +
      result.removed.length +
      linked.length +
      extras.length +
      pruned.length +
      (upNextChanged ? 1 : 0) +
      (addedChanged ? 1 : 0) >
    0;
  if (!changed) console.log("books.json is already up to date.");
  if (changed && !dryRun) {
    raw.books = result.books;
    raw.up_next = upNext;
    if (addedDetails.length) raw.added_details = addedDetails;
    else delete raw.added_details;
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
