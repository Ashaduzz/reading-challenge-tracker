// Lays site-settings.json (the owner editor's file) over books.json for the
// build. books.json is never changed by this: the editor's choices live only
// in site-settings.json, so the BookOrbit sync can't overwrite them.
//
// Order of what wins, for one book:
//   - an edit made in the editor (review, genres, reread, cover, Goodreads)
//   - then whatever books.json has (BookOrbit sync, covers.json, hand edits)
// Rereads (a book's "rereads" list, from BookOrbit) become entries of their
// own here, except the ones hidden in the editor.
// A book added in the editor is left out if books.json already has it (for
// example once BookOrbit marks it read), so it never shows twice.

import { readFile } from "node:fs/promises";
import path from "node:path";

import { closeBook, hiddenList, isHidden, sameBook } from "./bookorbit-sync.mjs";
import { cleanSettings } from "./site-settings.mjs";

export const SETTINGS_FILE = "site-settings.json";

export async function loadSettings(root) {
  let text;
  try {
    text = await readFile(path.join(root, SETTINGS_FILE), "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return cleanSettings(null);
    throw err;
  }
  return cleanSettings(JSON.parse(text));
}

// Every book that must stay off the site: books.json's old "hidden" list
// and the editor's.
export function allHidden(raw, settings) {
  return [...hiddenList(raw), ...(settings?.hidden || [])];
}

// Goals from books.json, with the editor's on top. A goal of 0 removes one.
export function mergedGoals(raw, settings) {
  const goals = {};
  const base = raw?.goals && typeof raw.goals === "object" ? raw.goals : {};
  for (const [year, n] of Object.entries(base)) if (!year.startsWith("_")) goals[year] = n;
  for (const [year, n] of Object.entries(settings?.goals || {})) goals[year] = n;
  for (const [year, n] of Object.entries(goals)) if (!n) delete goals[year];
  return goals;
}

// Is this the reread the editor hid? By BookOrbit's read id, so it stays
// hidden when its dates are corrected; by finish date when there is no id.
export function isHiddenReread(book, reread, hiddenRereads) {
  return hiddenRereads.some(
    (h) =>
      closeBook(h, book) &&
      (h.read_id != null && reread.bookorbit_read_id != null
        ? h.read_id === reread.bookorbit_read_id
        : h.date_finished === reread.date_finished)
  );
}

// Each book, followed by one entry per reread that isn't hidden: the same
// book with that read's own dates and rating. It stays off the Favourites
// shelf, which already has the book.
export function expandRereads(books, hiddenRereads = []) {
  return books.flatMap((book) => {
    const { rereads, ...own } = book;
    if (!Array.isArray(rereads) || own.status !== "read") return [own];
    const { date_started, date_finished, rating, favourite, ...shared } = own;
    return [
      own,
      ...rereads
        .filter((r) => r && typeof r === "object" && !isHiddenReread(book, r, hiddenRereads))
        .map((r) => ({
          ...shared,
          date_started: r.date_started,
          date_finished: r.date_finished,
          rating: r.rating,
          reread: true,
          first_read: date_finished,
        })),
    ];
  });
}

// What the sync found for a book typed into the editor (cover, Goodreads
// link, synopsis, series...). Anything typed in the editor goes over it.
function foundFor(added, list) {
  const hit = (Array.isArray(list) ? list : []).find((d) => d?.title === added.title && d.author === added.author);
  if (!hit) return {};
  const { cover_url, cover_file, cover_source, ...rest } = hit;
  return added.cover_url ? rest : { ...rest, cover_url, cover_file, cover_source };
}

// Returns { books, upNext, goals, warnings }: books.json's books with the
// editor's additions, hidden books taken out, and the editor's edits applied,
// plus the Up next shelf. The books are copies; raw is not changed.
export function applySettings(raw, settings, { applyCovers } = {}) {
  const warnings = [];
  const books = (Array.isArray(raw?.books) ? raw.books : [])
    .filter((b) => b && typeof b === "object")
    .map((b) => ({ ...b }));

  for (const added of settings.added_books) {
    if (books.some((b) => sameBook(b, added))) {
      warnings.push(`"${added.title}" added in the editor is already in books.json, so the books.json one is used.`);
      continue;
    }
    books.push({ ...foundFor(added, raw?.added_details), ...added, source: "editor" });
  }

  const hidden = allHidden(raw, settings);
  const shown = books.filter((b) => !isHidden(b, hidden));

  // covers.json and other cover rules run before the editor's own choices.
  applyCovers?.(shown);

  const find = (ref) => shown.find((b) => closeBook(b, ref)) || shown.find((b) => sameBook(b, ref));

  for (const edit of settings.book_edits) {
    const book = find(edit);
    if (!book) {
      warnings.push(`The editor has changes for "${edit.title}", which is not on the site.`);
      continue;
    }
    if ("review" in edit) {
      if (edit.review) book.review = edit.review;
      else delete book.review;
    }
    if (edit.genre) book.genre = edit.genre;
    if (typeof edit.reread === "boolean") book.reread = edit.reread;
    if (edit.goodreads_url) book.goodreads_url = edit.goodreads_url;
    if (edit.cover_url) {
      book.cover_url = edit.cover_url;
      delete book.cover_file;
      book.cover_source = "editor";
    }
  }

  settings.favourites.forEach((ref, i) => {
    const book = find(ref);
    if (book) book.favourite = i + 1;
    else warnings.push(`Favourite "${ref.title}" is not on the site, skipped.`);
  });

  // The Up next shelf: hidden books and books already on the site stay off,
  // and covers.json applies to it as well.
  const upNext = (Array.isArray(raw?.up_next) ? raw.up_next : [])
    .filter((b) => b && typeof b === "object" && !isHidden(b, hidden) && !shown.some((s) => sameBook(s, b)))
    .map((b) => ({ ...b }));
  applyCovers?.(upNext);

  return { books: expandRereads(shown, settings.hidden_rereads), upNext, goals: mergedGoals(raw, settings), warnings };
}

// What the page needs to know about the editor's choices.
export function siteBlock(settings) {
  const { text, theme, sections } = settings;
  return {
    title: text.title,
    tagline: text.tagline,
    about: text.about ? text.about.split("\n\n") : [],
    theme,
    sections,
  };
}

function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

// Puts the title and colour theme into the HTML itself, so the first paint
// already looks right. The theme is one of a fixed list of ids.
export function bakeIntoHtml(html, settings) {
  const title = escapeHtml(settings.text.title);
  // Replacement functions, so a "$" in the title is never read as a pattern.
  return html
    .replace(/<html lang="en">/, () => `<html lang="en" data-theme="${escapeHtml(settings.theme)}">`)
    .replace(/<title>((?:[^<]* · )?)[^<]*<\/title>/, (_, prefix) => `<title>${prefix}${title}</title>`)
    .replace(/(<a class="wordmark" href="\.\/">)[^<]*(<\/a>)/, (_, open, close) => `${open}${title}${close}`);
}
