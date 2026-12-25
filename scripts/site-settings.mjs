// site-settings.json: the choices you make in the owner editor.
//
// The editor (editor/) writes only this file. The site build reads it on top
// of books.json, so nothing here is ever overwritten by the BookOrbit sync:
//
//   text          the site's title, a tagline under it and a short "about me"
//   theme         one of THEMES (colours only; the layout stays the same)
//   sections      the order of the page's sections and which ones show
//   up_next_count how many "want to read" books the Up next shelf shows
//   goals         books to finish each year
//   hidden        books that never show on the site
//   hidden_rereads  single rereads to leave off; the book itself still shows
//   favourites    books for the Favourites shelf, in the order shown
//   book_edits    per-book changes: review, genres, reread, cover, Goodreads
//   added_books   books typed in by hand that are not in BookOrbit
//
// This module has no imports from Node, so the same checks run in the build,
// in the editor page and in the sign-in worker before anything is saved.
// Everything is treated as untrusted: unknown keys are dropped, text is
// cleaned and cut to length, and links must be Goodreads pages or covers
// from the allowed hosts.

import {
  cleanCoverUrl,
  cleanDate,
  cleanGoodreadsUrl,
  cleanPages,
  cleanParagraphs,
  cleanRating,
  cleanText,
  LIMITS,
} from "./site-data.mjs";

export const SETTINGS_VERSION = 1;

export const THEMES = [
  { id: "paper", name: "Paper", note: "Light: white page, with each year’s own colour" },
  { id: "midnight", name: "Midnight", note: "Dark: deep indigo with amber" },
  { id: "emerald", name: "Green room", note: "Dark: bottle green with brass" },
  { id: "ember", name: "Fireside", note: "Dark: wine-dark with warm amber" },
  { id: "twilight", name: "Twilight", note: "Dark: dusky violet with rose" },
];

export const SECTIONS = [
  // This year first, then what's on the go, then everything ever read.
  { id: "shelf", name: "Bookshelf (this year)" },
  { id: "numbers", name: "Numbers (this year)" },
  { id: "now", name: "Reading now" },
  { id: "next", name: "Up next" },
  { id: "favourites", name: "All-time favourites" },
  { id: "reviews", name: "Reviews" },
  { id: "library", name: "All books" },
];

export const SETTINGS_LIMITS = {
  title: 60,
  tagline: 160,
  about: 1500,
  favourites: 24,
  hidden: 500,
  hiddenRereads: 500,
  bookEdits: 2000,
  addedBooks: 500,
  goal: 1000,
  upNext: 24,
};

export const UP_NEXT_DEFAULT = 6;

const THEME_IDS = new Set(THEMES.map((t) => t.id));
const SECTION_IDS = SECTIONS.map((s) => s.id);
const STATUSES = new Set(["read", "reading"]);

export function defaultSettings() {
  return {
    version: SETTINGS_VERSION,
    text: { title: "Ashad’s Books", tagline: "", about: "" },
    theme: "paper",
    sections: SECTIONS.map((s) => ({ id: s.id, show: true })),
    up_next_count: UP_NEXT_DEFAULT,
    goals: {},
    hidden: [],
    hidden_rereads: [],
    favourites: [],
    book_edits: [],
    added_books: [],
  };
}

function isObject(value) {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

// Same key as the site uses to tell books apart.
export function bookKey(book) {
  const norm = (t) =>
    String(t || "")
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  return `${norm(book.title)}|${norm(book.author)}`;
}

function cleanRef(value) {
  if (!isObject(value)) return null;
  const title = cleanText(value.title, LIMITS.title);
  if (!title) return null;
  return { title, author: cleanText(value.author, LIMITS.author) || "" };
}

function cleanRefs(list, max, where, warnings) {
  if (list == null) return [];
  if (!Array.isArray(list)) {
    warnings.push(`${where} is not a list, ignored.`);
    return [];
  }
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const ref = cleanRef(item);
    if (!ref) {
      warnings.push(`${where} has an entry without a title, skipped.`);
      continue;
    }
    const key = bookKey(ref);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(ref);
    if (out.length >= max) {
      if (list.length > max) warnings.push(`${where}: only the first ${max} are used.`);
      break;
    }
  }
  return out;
}

// One reread: the book, the day it was finished and, when BookOrbit knows it,
// the id of that read there.
function cleanHiddenRereads(list, warnings) {
  if (list == null) return [];
  if (!Array.isArray(list)) {
    warnings.push("hidden_rereads is not a list, ignored.");
    return [];
  }
  const byKey = new Map();
  for (const item of list.slice(0, SETTINGS_LIMITS.hiddenRereads)) {
    const ref = cleanRef(item);
    const finished = ref && cleanDate(item.date_finished);
    if (!finished) {
      warnings.push("hidden_rereads has an entry without a title or finish date, skipped.");
      continue;
    }
    const entry = { ...ref, date_finished: finished };
    if (Number.isSafeInteger(item.read_id) && item.read_id > 0) entry.read_id = item.read_id;
    byKey.set(`${bookKey(ref)}|${entry.read_id ?? finished}`, entry);
  }
  return [...byKey.values()];
}

function cleanGenres(value) {
  const list = (Array.isArray(value) ? value : [value])
    .map((g) => cleanText(g, LIMITS.genre))
    .filter(Boolean);
  return [...new Set(list)].slice(0, LIMITS.genres);
}

// A review is kept as written (paragraphs split on blank lines). An empty
// string means "show no review", even if BookOrbit or books.json has one.
function cleanReviewText(value) {
  if (value === "") return "";
  const paras = cleanParagraphs(value, LIMITS.review);
  return paras ? paras.join("\n\n") : null;
}

function cleanEdit(value, where, warnings) {
  const ref = cleanRef(value);
  if (!ref) {
    warnings.push(`${where} has no title, skipped.`);
    return null;
  }
  const edit = { ...ref };
  if ("review" in value) {
    const review = cleanReviewText(value.review);
    if (review != null) edit.review = review;
  }
  if ("genre" in value) {
    const genres = cleanGenres(value.genre);
    if (genres.length) edit.genre = genres;
  }
  if (typeof value.reread === "boolean") edit.reread = value.reread;
  if (value.cover_url) {
    const cover = cleanCoverUrl(value.cover_url);
    if (cover) edit.cover_url = cover;
    else warnings.push(`${where} "${ref.title}": that cover link is not from an allowed image host, dropped.`);
  }
  if (value.goodreads_url) {
    const link = cleanGoodreadsUrl(value.goodreads_url);
    if (link) edit.goodreads_url = link;
    else warnings.push(`${where} "${ref.title}": that is not a Goodreads book link, dropped.`);
  }
  return Object.keys(edit).length > 2 ? edit : null;
}

function cleanAdded(value, where, warnings) {
  const ref = cleanRef(value);
  if (!ref) {
    warnings.push(`${where} has no title, skipped.`);
    return null;
  }
  const status = String(value.status || "read").toLowerCase();
  if (!STATUSES.has(status)) {
    warnings.push(`${where} "${ref.title}" needs status read or reading, skipped.`);
    return null;
  }
  const book = { ...ref, author: ref.author || "Unknown author", status };
  const started = cleanDate(value.date_started);
  if (started) book.date_started = started;
  if (status === "read") {
    const finished = cleanDate(value.date_finished);
    if (!finished) {
      warnings.push(`${where} "${ref.title}" is read but has no finish date, skipped.`);
      return null;
    }
    book.date_finished = finished;
    if (started && started > finished) {
      warnings.push(`${where} "${ref.title}" starts after it ends, start date dropped.`);
      delete book.date_started;
    }
    const rating = cleanRating(value.rating);
    if (rating != null) book.rating = rating;
  }
  const pages = cleanPages(value.page_count);
  if (pages) book.page_count = pages;
  const genres = cleanGenres(value.genre);
  if (genres.length) book.genre = genres;
  if (value.reread === true) book.reread = true;
  const review = cleanReviewText(value.review);
  if (review) book.review = review;
  const cover = value.cover_url ? cleanCoverUrl(value.cover_url) : null;
  if (cover) book.cover_url = cover;
  else if (value.cover_url)
    warnings.push(`${where} "${ref.title}": that cover link is not from an allowed image host, dropped.`);
  const link = value.goodreads_url ? cleanGoodreadsUrl(value.goodreads_url) : null;
  if (link) book.goodreads_url = link;
  else if (value.goodreads_url)
    warnings.push(`${where} "${ref.title}": that is not a Goodreads book link, dropped.`);
  return book;
}

// Returns { settings, warnings }. settings always has every key, so callers
// never need to check for missing ones.
export function cleanSettings(raw) {
  const warnings = [];
  const out = defaultSettings();
  if (raw == null) return { settings: out, warnings };
  if (!isObject(raw)) {
    warnings.push("site-settings.json is not an object, so the defaults are used.");
    return { settings: out, warnings };
  }

  if (isObject(raw.text)) {
    const title = cleanText(raw.text.title, SETTINGS_LIMITS.title);
    if (title) out.text.title = title;
    out.text.tagline = cleanText(raw.text.tagline, SETTINGS_LIMITS.tagline) || "";
    const about = cleanParagraphs(raw.text.about, SETTINGS_LIMITS.about);
    out.text.about = about ? about.join("\n\n") : "";
  }

  if (raw.theme != null) {
    if (THEME_IDS.has(raw.theme)) out.theme = raw.theme;
    else warnings.push(`theme "${String(raw.theme).slice(0, 40)}" is not one of ${[...THEME_IDS].join(", ")}, so paper is used.`);
  }

  if (Array.isArray(raw.sections)) {
    const seen = new Set();
    const order = [];
    for (const s of raw.sections) {
      const id = isObject(s) ? s.id : s;
      if (!SECTION_IDS.includes(id) || seen.has(id)) continue;
      seen.add(id);
      order.push({ id, show: !(isObject(s) && s.show === false) });
    }
    // A section the file doesn't list (a new one) goes right after the
    // section it usually follows.
    for (const [at, id] of SECTION_IDS.entries()) {
      if (seen.has(id)) continue;
      const after = order.findIndex((s) => s.id === SECTION_IDS[at - 1]);
      order.splice(after + 1, 0, { id, show: true });
      seen.add(id);
    }
    out.sections = order;
  }

  if (raw.up_next_count != null) {
    const n = Number(raw.up_next_count);
    if (Number.isInteger(n) && n >= 1 && n <= SETTINGS_LIMITS.upNext) out.up_next_count = n;
    else warnings.push(`up_next_count must be a whole number from 1 to ${SETTINGS_LIMITS.upNext}, so ${UP_NEXT_DEFAULT} is used.`);
  }

  if (isObject(raw.goals)) {
    for (const [year, goal] of Object.entries(raw.goals)) {
      if (year.startsWith("_")) continue;
      const n = Number(goal);
      if (/^\d{4}$/.test(year) && Number.isInteger(n) && n >= 0 && n <= SETTINGS_LIMITS.goal)
        out.goals[year] = n;
      else warnings.push(`goals["${year.slice(0, 20)}"] is not a year with a whole-number goal, skipped.`);
    }
  }

  out.hidden = cleanRefs(raw.hidden, SETTINGS_LIMITS.hidden, "hidden", warnings);
  out.hidden_rereads = cleanHiddenRereads(raw.hidden_rereads, warnings);
  out.favourites = cleanRefs(raw.favourites, SETTINGS_LIMITS.favourites, "favourites", warnings);

  if (Array.isArray(raw.book_edits)) {
    const byKey = new Map();
    for (const [i, value] of raw.book_edits.slice(0, SETTINGS_LIMITS.bookEdits).entries()) {
      if (!isObject(value)) continue;
      const edit = cleanEdit(value, `book_edits[${i}]`, warnings);
      if (edit) byKey.set(bookKey(edit), edit);
    }
    out.book_edits = [...byKey.values()];
  }

  if (Array.isArray(raw.added_books)) {
    const byKey = new Map();
    for (const [i, value] of raw.added_books.slice(0, SETTINGS_LIMITS.addedBooks).entries()) {
      if (!isObject(value)) continue;
      const book = cleanAdded(value, `added_books[${i}]`, warnings);
      if (book) byKey.set(bookKey(book), book);
    }
    out.added_books = [...byKey.values()];
  }

  return { settings: out, warnings };
}

// The file as the editor saves it: stable key order, two-space indent.
export function formatSettings(settings) {
  return `${JSON.stringify(settings, null, 2)}\n`;
}
