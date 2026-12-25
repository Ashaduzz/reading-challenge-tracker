// Turns books.json into the clean data the site reads (data.json).
//
// Everything in books.json is treated as untrusted: it is edited by hand and
// by the BookOrbit sync, which copies text from another server. Each field is
// checked for type, shape and length; anything that does not pass is dropped
// with a warning instead of reaching the page. The page itself only ever
// writes this text with textContent, so even a title like "<script>" shows up
// as plain text.

export const LIMITS = {
  title: 200,
  author: 160,
  genre: 40,
  genres: 6,
  review: 4000,
  synopsis: 2200,
  series: 80,
  books: 5000,
  upNext: 24,
};

// Covers are downloaded at build time and served from this site, so the page
// never loads images from anywhere else. Only these hosts are fetched.
export const COVER_HOSTS = new Set([
  "covers.openlibrary.org",
  "books.google.com",
  "books.googleusercontent.com",
]);

// Covers saved in the repository by the BookOrbit sync (book-extras.mjs).
const COVER_FILE_RE = /^covers\/bookorbit\/\d{1,12}-[a-z0-9]{1,12}\.(jpg|png|webp)$/i;

// Links to Goodreads: a book page, an ISBN lookup or a search. Nothing else
// leaves the site.
const GOODREADS_RE =
  /^https:\/\/www\.goodreads\.com\/(book\/show\/\d{1,12}|book\/isbn\/[0-9X]{10,13}|search\?q=[A-Za-z0-9%._~+-]{1,300})$/;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

// Removes control characters and odd whitespace, collapses runs of spaces.
export function cleanText(value, max) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = String(value)
    .normalize("NFC")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁦-⁩﻿]/g, "")
    .replace(/[ \t]+/g, " ")
    .trim();
  if (!text) return null;
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

// Longer text keeps its paragraph breaks.
export function cleanParagraphs(value, max) {
  if (typeof value !== "string") return null;
  const paras = value
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/)
    .map((p) => cleanText(p.replace(/\n/g, " "), max))
    .filter(Boolean);
  if (!paras.length) return null;
  let total = 0;
  const kept = [];
  for (const p of paras) {
    if (total + p.length > max) break;
    kept.push(p);
    total += p.length;
  }
  return kept.length ? kept : [paras[0].slice(0, max)];
}

export function cleanDate(value) {
  if (typeof value !== "string") return null;
  const m = DATE_RE.exec(value.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (
    y < 1900 ||
    y > 2200 ||
    date.getUTCMonth() !== mo - 1 ||
    date.getUTCDate() !== d
  )
    return null;
  return m[0];
}

// Ratings are 0 to 5 in quarter steps.
export function cleanRating(value) {
  const n = Number(value);
  if (value === null || value === "" || !Number.isFinite(n)) return null;
  if (n <= 0 || n > 5) return null;
  return Math.round(n * 4) / 4;
}

export function cleanPages(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 && n < 20000 ? n : null;
}

export function cleanCoverUrl(value) {
  if (typeof value !== "string") return null;
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (!COVER_HOSTS.has(url.hostname)) return null;
  if (url.username || url.password || url.port) return null;
  url.protocol = "https:";
  return url.href;
}

export function cleanCoverFile(value) {
  if (typeof value !== "string") return null;
  const file = value.trim();
  return COVER_FILE_RE.test(file) ? file : null;
}

export function cleanGoodreadsUrl(value) {
  if (typeof value !== "string") return null;
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.hostname === "goodreads.com") url.hostname = "www.goodreads.com";
  url.protocol = "https:";
  url.hash = "";
  const href = url.href;
  return GOODREADS_RE.test(href) ? href : null;
}

export function slugify(text) {
  const slug = String(text)
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return slug || "book";
}

// The cover and Goodreads fields every kind of entry can carry.
function cleanLinks(entry, book, where, title, warnings) {
  const coverFile = cleanCoverFile(entry.cover_file);
  if (entry.cover_file && !coverFile)
    warnings.push(`${where} "${title}" has a cover file outside covers/bookorbit/, dropped.`);
  const cover = coverFile ? null : cleanCoverUrl(entry.cover_url);
  if (!coverFile && entry.cover_url && !cover)
    warnings.push(`${where} "${title}" has a cover from a host that is not allowed, dropped.`);
  if (coverFile) book.coverFile = coverFile;
  else if (cover) book.coverSource = cover;

  const goodreads = cleanGoodreadsUrl(entry.goodreads_url);
  if (entry.goodreads_url && !goodreads)
    warnings.push(`${where} "${title}" has a Goodreads link that is not a Goodreads book or search page, dropped.`);
  if (goodreads) book.goodreads = goodreads;
}

// The details the sync fills in: synopsis and series.
function cleanDetails(entry, book) {
  const synopsis = cleanParagraphs(entry.synopsis, LIMITS.synopsis);
  if (synopsis) book.synopsis = synopsis;
  const series = cleanText(entry.series, LIMITS.series);
  if (series) {
    const n = entry.series_number;
    book.series = Number.isInteger(n) && n > 0 && n < 1000 ? { name: series, n } : { name: series };
  }
}

// The Up next shelf (books.json "up_next", written by the BookOrbit sync):
// title, author, pages, genre, series, synopsis, cover and Goodreads link
// only, in the order given. Returns { upNext, warnings }.
export function normalizeUpNext(list, limit = LIMITS.upNext) {
  const warnings = [];
  const upNext = [];
  for (const [index, entry] of (Array.isArray(list) ? list : []).entries()) {
    if (upNext.length >= Math.min(limit, LIMITS.upNext)) break;
    const where = `up_next[${index}]`;
    if (!entry || typeof entry !== "object") continue;
    const title = cleanText(entry.title, LIMITS.title);
    if (!title) {
      warnings.push(`${where} has no title, skipped.`);
      continue;
    }
    const book = { title, author: cleanText(entry.author, LIMITS.author) || "Unknown author" };
    const pages = cleanPages(entry.page_count);
    if (pages) book.pages = pages;
    const genre = cleanText(Array.isArray(entry.genre) ? entry.genre[0] : entry.genre, LIMITS.genre);
    if (genre) book.genres = [genre];
    cleanDetails(entry, book);
    cleanLinks(entry, book, where, title, warnings);
    upNext.push(book);
  }
  return { upNext, warnings };
}

// Returns { books, goals, warnings }. Book order: finish date, then start.
export function normalizeLibrary(raw) {
  const warnings = [];
  const list = Array.isArray(raw?.books) ? raw.books : [];
  if (list.length > LIMITS.books)
    warnings.push(`Only the first ${LIMITS.books} books are used.`);

  const books = [];
  for (const [index, entry] of list.slice(0, LIMITS.books).entries()) {
    const where = `books[${index}]`;
    if (!entry || typeof entry !== "object") {
      warnings.push(`${where} is not a book, skipped.`);
      continue;
    }
    const title = cleanText(entry.title, LIMITS.title);
    if (!title) {
      warnings.push(`${where} has no title, skipped.`);
      continue;
    }
    const status = String(entry.status || "").toLowerCase();
    const reading = status === "reading" || status === "currently reading";
    if (!reading && status !== "read") {
      warnings.push(`${where} "${title}" has status "${status}", skipped.`);
      continue;
    }
    const book = {
      title,
      author: cleanText(entry.author, LIMITS.author) || "Unknown author",
      status: reading ? "reading" : "read",
    };

    const started = cleanDate(entry.date_started);
    if (entry.date_started && !started)
      warnings.push(`${where} "${title}" has a bad start date, dropped.`);
    if (started) book.started = started;

    if (!reading) {
      const finished = cleanDate(entry.date_finished);
      if (!finished) {
        warnings.push(`${where} "${title}" is read but has no valid finish date, skipped.`);
        continue;
      }
      book.finished = finished;
      if (book.started && book.started > finished) {
        warnings.push(`${where} "${title}" starts after it ends, start dropped.`);
        delete book.started;
      }
      const rating = cleanRating(entry.rating);
      if (rating != null) book.rating = rating;
    }

    const pages = cleanPages(entry.page_count);
    if (pages) book.pages = pages;

    const genres = (Array.isArray(entry.genre) ? entry.genre : [entry.genre])
      .map((g) => cleanText(g, LIMITS.genre))
      .filter(Boolean);
    const unique = [...new Set(genres)].slice(0, LIMITS.genres);
    if (unique.length) book.genres = unique;

    if (entry.reread === true) book.reread = true;
    // Only on a reread whose original read is on the site as well.
    const firstRead = cleanDate(entry.first_read);
    if (firstRead) book.firstRead = firstRead;

    // Place on the Favourites shelf, set by the owner editor.
    if (Number.isInteger(entry.favourite) && entry.favourite > 0 && entry.favourite <= 100)
      book.favourite = entry.favourite;

    const review = cleanParagraphs(entry.review, LIMITS.review);
    if (review) book.review = review;

    cleanDetails(entry, book);

    cleanLinks(entry, book, where, title, warnings);

    books.push(book);
  }

  books.sort(
    (a, b) =>
      (a.finished || "9999").localeCompare(b.finished || "9999") ||
      (a.started || "").localeCompare(b.started || "") ||
      a.title.localeCompare(b.title)
  );

  const used = new Set();
  for (const book of books) {
    let id = slugify(book.title);
    if (used.has(id)) {
      const year = (book.finished || book.started || "").slice(0, 4);
      id = year ? `${id}-${year}` : id;
      let n = 2;
      const base = id;
      while (used.has(id)) id = `${base}-${n++}`;
    }
    used.add(id);
    book.id = id;
  }

  const goals = {};
  const rawGoals = raw?.goals && typeof raw.goals === "object" ? raw.goals : {};
  for (const [year, goal] of Object.entries(rawGoals)) {
    const n = Number(goal);
    if (/^\d{4}$/.test(year) && Number.isInteger(n) && n > 0 && n <= 1000)
      goals[year] = n;
    else if (!year.startsWith("_"))
      warnings.push(`goals["${year}"] is not a year with a whole-number goal, skipped.`);
  }

  return { books, goals, warnings };
}
