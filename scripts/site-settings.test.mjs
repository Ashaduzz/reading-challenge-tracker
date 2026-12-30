import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { applySettings, bakeIntoHtml, mergedGoals, siteBlock } from "./apply-settings.mjs";
import { normalizeLibrary } from "./site-data.mjs";
import { cleanSettings, defaultSettings, SECTIONS } from "./site-settings.mjs";

const books = [
  { title: "Dune", author: "Frank Herbert", status: "read", date_finished: "2026-01-04", rating: 4, review: "From BookOrbit." },
  { title: "Mistborn: The Final Empire", author: "Brandon Sanderson", status: "read", date_finished: "2026-02-01", cover_file: "covers/bookorbit/1-a.jpg" },
  { title: "Emma", author: "Jane Austen", status: "reading", date_started: "2026-03-01" },
];

test("the repository's site-settings.json is valid as it stands", async () => {
  const raw = JSON.parse(await readFile(new URL("../site-settings.json", import.meta.url), "utf8"));
  const { settings, warnings } = cleanSettings(raw);
  assert.deepEqual(warnings, []);
  // An editor page from before the numbers joined the shelf can still save
  // the old section, which mustn't stop the site from publishing.
  const sections = raw.sections.filter((s) => s.id !== "numbers");
  assert.deepEqual(settings, { ...raw, sections });
});

test("settings saved when Numbers was its own section still load", () => {
  const { settings, warnings } = cleanSettings({
    sections: [{ id: "shelf" }, { id: "numbers", show: false }, { id: "now", show: false }],
  });
  assert.deepEqual(warnings, []);
  assert.deepEqual(settings.sections.slice(0, 2), [{ id: "shelf", show: true }, { id: "now", show: false }]);
  assert.equal(settings.sections.length, SECTIONS.length);
});

test("a missing or broken settings file gives the defaults", () => {
  assert.deepEqual(cleanSettings(null).settings, defaultSettings());
  const { settings, warnings } = cleanSettings("nope");
  assert.deepEqual(settings, defaultSettings());
  assert.equal(warnings.length, 1);
});

test("unknown keys, themes and sections are dropped and text is cleaned", () => {
  const { settings, warnings } = cleanSettings({
    evil: "<script>",
    text: { title: "  My\u0000 Books‮ ", tagline: "x".repeat(500), about: "One.\n\nTwo." },
    theme: "url(javascript:alert(1))",
    sections: [{ id: "library" }, { id: "nope" }, { id: "shelf", show: false }, "library"],
  });
  assert.equal(settings.evil, undefined);
  assert.equal(settings.text.title, "My Books");
  assert.equal(settings.text.tagline.length, 160);
  assert.equal(settings.text.about, "One.\n\nTwo.");
  assert.equal(settings.theme, "paper");
  assert.ok(warnings.some((w) => w.startsWith("theme")));
  // Listed sections first, in order, then the rest where they usually go.
  assert.deepEqual(settings.sections.map((s) => s.id), ["library", "shelf", "now", "next", "favourites", "reviews"]);
  assert.equal(settings.sections.find((s) => s.id === "shelf").show, false);
  assert.equal(settings.sections.length, SECTIONS.length);
});

test("links must be Goodreads pages and covers from allowed hosts", () => {
  const { settings, warnings } = cleanSettings({
    book_edits: [
      { title: "Dune", author: "Frank Herbert", cover_url: "https://evil.example/x.jpg", goodreads_url: "javascript:alert(1)" },
      { title: "Emma", author: "Jane Austen", cover_url: "http://covers.openlibrary.org/b/id/1-L.jpg", goodreads_url: "https://goodreads.com/book/show/6969" },
    ],
  });
  assert.equal(warnings.length, 2);
  assert.deepEqual(settings.book_edits, [
    { title: "Emma", author: "Jane Austen", cover_url: "https://covers.openlibrary.org/b/id/1-L.jpg", goodreads_url: "https://www.goodreads.com/book/show/6969" },
  ]);
});

test("added books need a valid status and finish date", () => {
  const { settings } = cleanSettings({
    added_books: [
      { title: "A", author: "X", status: "read", date_finished: "2026-13-01" },
      { title: "B", author: "Y", status: "abandoned" },
      { title: "C", author: "Z", status: "read", date_finished: "2026-05-01", date_started: "2026-06-01", rating: 4.3 },
      { title: "D", status: "reading", rating: 5 },
    ],
  });
  assert.deepEqual(settings.added_books, [
    { title: "C", author: "Z", status: "read", date_finished: "2026-05-01", rating: 4.25 },
    { title: "D", author: "Unknown author", status: "reading" },
  ]);
});

test("goals: the editor's win, and 0 removes a year", () => {
  const { settings } = cleanSettings({ goals: { 2026: 60, 2025: 0, abc: 3, 2027: -1 } });
  assert.deepEqual(settings.goals, { 2026: 60, 2025: 0 });
  assert.deepEqual(mergedGoals({ goals: { 2025: 30, 2026: 50, _about: "x" } }, settings), { 2026: 60 });
});

test("the editor's choices are laid over books.json without changing it", () => {
  const { settings } = cleanSettings({
    hidden: [{ title: "Emma", author: "Jane Austen" }],
    favourites: [{ title: "The Final Empire", author: "Brandon Sanderson" }, { title: "Dune", author: "Frank Herbert" }, { title: "Gone", author: "Nobody" }],
    book_edits: [
      { title: "Dune", author: "Frank Herbert", review: "" },
      { title: "Mistborn: The Final Empire", author: "Brandon Sanderson", review: "Great heist.\n\nLoved Vin.", reread: true, genre: ["Fantasy"], cover_url: "https://covers.openlibrary.org/b/id/2-L.jpg" },
    ],
    added_books: [
      { title: "Dune", author: "Frank Herbert", status: "read", date_finished: "2020-01-01" },
      { title: "Piranesi", author: "Susanna Clarke", status: "read", date_finished: "2026-04-01", rating: 5 },
    ],
  });
  const before = JSON.stringify(books);
  const merged = applySettings({ books }, settings);
  assert.equal(JSON.stringify(books), before);

  const titles = merged.books.map((b) => b.title);
  assert.deepEqual(titles, ["Dune", "Mistborn: The Final Empire", "Piranesi"]);
  assert.equal(merged.books[0].review, undefined);
  assert.equal(merged.books[0].date_finished, "2026-01-04");
  const mistborn = merged.books[1];
  assert.equal(mistborn.review, "Great heist.\n\nLoved Vin.");
  assert.equal(mistborn.reread, true);
  assert.equal(mistborn.cover_file, undefined);
  assert.equal(mistborn.cover_url, "https://covers.openlibrary.org/b/id/2-L.jpg");
  assert.equal(mistborn.favourite, 1);
  assert.equal(merged.books[0].favourite, 2);
  assert.ok(merged.warnings.some((w) => w.includes("Gone")));
  assert.ok(merged.warnings.some((w) => w.includes("already in books.json")));

  const lib = normalizeLibrary({ books: merged.books, goals: merged.goals });
  assert.equal(lib.books.find((b) => b.title.startsWith("Mistborn")).favourite, 1);
  assert.deepEqual(lib.books.find((b) => b.title.startsWith("Mistborn")).review, ["Great heist.", "Loved Vin."]);
});

test("the title and theme are baked into the page safely", () => {
  const { settings } = cleanSettings({ text: { title: 'Joy\'s <b>"Books"</b> $& $1' }, theme: "ember" });
  const html = bakeIntoHtml(
    '<html lang="en">\n<title>Old</title>\n<a class="wordmark" href="./">Old</a>',
    settings
  );
  assert.equal(
    html,
    '<html lang="en" data-theme="ember">\n<title>Joy\'s &lt;b&gt;&quot;Books&quot;&lt;/b&gt; $&amp; $1</title>\n<a class="wordmark" href="./">Joy\'s &lt;b&gt;&quot;Books&quot;&lt;/b&gt; $&amp; $1</a>'
  );
  assert.equal(bakeIntoHtml("<title>Page not found · Old</title>", settings), "<title>Page not found · Joy's &lt;b&gt;&quot;Books&quot;&lt;/b&gt; $&amp; $1</title>");
  assert.deepEqual(siteBlock(cleanSettings({ text: { about: "a\n\nb" } }).settings).about, ["a", "b"]);
});

test("rereads show as their own entries unless hidden", () => {
  const raw = {
    books: [
      {
        title: "Assassin's Quest", author: "Robin Hobb", status: "read", date_started: "2026-08-07", date_finished: "2026-08-12", rating: 4, review: "Long walk.",
        rereads: [
          { date_started: "2026-12-12", date_finished: "2026-12-21", rating: 5, bookorbit_read_id: 90 },
          { date_finished: "2027-02-01" },
        ],
      },
    ],
  };
  const ref = { title: "Assassin's Quest", author: "Robin Hobb" };
  const shownWith = (hidden_rereads, extra = {}) => {
    const { settings } = cleanSettings({ hidden_rereads, favourites: [ref], ...extra });
    return normalizeLibrary(applySettings(raw, settings)).books;
  };

  const [first, second, third] = shownWith([]);
  assert.deepEqual([first.finished, first.rating, first.reread, first.favourite], ["2026-08-12", 4, undefined, 1]);
  assert.deepEqual([second.finished, second.rating, second.reread, second.favourite, second.firstRead], ["2026-12-21", 5, true, undefined, "2026-08-12"]);
  assert.deepEqual([third.finished, third.started, third.rating], ["2027-02-01", undefined, undefined]);
  assert.equal(new Set([first.id, second.id, third.id]).size, 3);
  assert.equal(first.id, "assassin-s-quest");

  const finished = (books) => books.map((b) => b.finished);
  // By read id, even after its date changed in BookOrbit; by date without one.
  assert.deepEqual(finished(shownWith([{ ...ref, date_finished: "2026-12-20", read_id: 90 }])), ["2026-08-12", "2027-02-01"]);
  assert.deepEqual(finished(shownWith([{ ...ref, date_finished: "2027-02-01" }])), ["2026-08-12", "2026-12-21"]);
  // Hiding the book hides its rereads too.
  assert.deepEqual(shownWith([], { hidden: [ref] }), []);
});

test("hidden rereads need a title and a real finish date", () => {
  const { settings, warnings } = cleanSettings({
    hidden_rereads: [{ title: "Dune", date_finished: "2026-13-01" }, { date_finished: "2026-01-01" }, { title: "Dune", author: "Frank Herbert", date_finished: "2026-01-11", read_id: "x", extra: 1 }],
  });
  assert.deepEqual(settings.hidden_rereads, [{ title: "Dune", author: "Frank Herbert", date_finished: "2026-01-11" }]);
  assert.equal(warnings.length, 2);
});

test("a book typed into the editor shows what the sync found, under what was typed", () => {
  const { settings } = cleanSettings({
    added_books: [
      { title: "Piranesi", author: "Susanna Clarke", status: "read", date_finished: "2026-05-01", genre: ["Mystery"] },
      { title: "Babel", author: "R.F. Kuang", status: "reading", cover_url: "https://covers.openlibrary.org/b/id/9-L.jpg" },
    ],
  });
  const found = (title, author) => ({ title, author, genre: ["Fantasy"], synopsis: "A house.\n\nAn ocean.", cover_file: "covers/bookorbit/7-abc.jpg" });
  const raw = { books: [], added_details: [found("Piranesi", "Susanna Clarke"), found("Babel", "R.F. Kuang")] };
  const { books: out, warnings } = normalizeLibrary(applySettings(raw, settings));
  assert.deepEqual(warnings, []);
  assert.deepEqual(out[0].genres, ["Mystery"]);
  assert.deepEqual(out[0].synopsis, ["A house.", "An ocean."]);
  assert.equal(out[0].coverFile, "covers/bookorbit/7-abc.jpg");
  assert.equal(out[1].coverSource, "https://covers.openlibrary.org/b/id/9-L.jpg");
  assert.equal(out[1].coverFile, undefined);
});
