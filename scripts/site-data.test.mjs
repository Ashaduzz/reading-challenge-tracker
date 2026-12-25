import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { imageInfo } from "./build.mjs";
import {
  cleanCoverFile,
  cleanCoverUrl,
  cleanGoodreadsUrl,
  cleanDate,
  cleanParagraphs,
  cleanRating,
  normalizeUpNext,
  cleanText,
  normalizeLibrary,
  slugify,
} from "./site-data.mjs";

test("cleanText strips control and bidi characters and caps length", () => {
  assert.equal(cleanText("  Dune\u0000‮  ", 50), "Dune");
  assert.equal(cleanText("a".repeat(20), 10), `${"a".repeat(9)}…`);
  assert.equal(cleanText({}, 10), null);
  assert.equal(cleanText("   ", 10), null);
});

test("markup in text is kept as plain characters, never interpreted", () => {
  const title = '<img src=x onerror="alert(1)">';
  assert.equal(cleanText(title, 200), title);
});

test("cleanCoverUrl only allows known cover hosts over https", () => {
  assert.equal(
    cleanCoverUrl("http://covers.openlibrary.org/b/id/1-L.jpg"),
    "https://covers.openlibrary.org/b/id/1-L.jpg"
  );
  for (const bad of [
    "javascript:alert(1)",
    "data:image/png;base64,AAAA",
    "https://evil.example/cover.jpg",
    "https://user:pw@covers.openlibrary.org/x.jpg",
    "https://covers.openlibrary.org:8443/x.jpg",
    "//covers.openlibrary.org/x.jpg",
    42,
  ])
    assert.equal(cleanCoverUrl(bad), null, String(bad));
});

test("cleanDate accepts real calendar dates only", () => {
  assert.equal(cleanDate("2025-02-28"), "2025-02-28");
  assert.equal(cleanDate("2025-02-30"), null);
  assert.equal(cleanDate("2025-2-3"), null);
  assert.equal(cleanDate("2025-01-01T00:00:00Z"), null);
});

test("cleanRating rounds to quarter stars within 0 to 5", () => {
  assert.equal(cleanRating(4.3), 4.25);
  assert.equal(cleanRating("5"), 5);
  assert.equal(cleanRating(6), null);
  assert.equal(cleanRating(0), null);
  assert.equal(cleanRating(null), null);
  assert.equal(cleanRating("abc"), null);
});

test("cleanParagraphs keeps paragraph breaks", () => {
  assert.deepEqual(cleanParagraphs("One\nline.\n\nTwo.", 100), ["One line.", "Two."]);
  assert.equal(cleanParagraphs("", 100), null);
});

test("slugify makes safe ids", () => {
  assert.equal(slugify("11/22/63"), "11-22-63");
  assert.equal(slugify("Les Misérables & Co."), "les-miserables-and-co");
  assert.equal(slugify("!!!"), "book");
});

test("normalizeLibrary keeps good books and drops bad ones with warnings", () => {
  const { books, goals, warnings } = normalizeLibrary({
    goals: { _about: "x", 2026: 52, 2027: "lots" },
    books: [
      { title: "Dune", author: "Frank Herbert", status: "read", date_finished: "2026-01-04", rating: 4.5, genre: ["Science Fiction"], cover_url: "https://covers.openlibrary.org/b/id/1-L.jpg", page_count: 600, review: "Great." },
      { title: "Dune", author: "Frank Herbert", status: "read", date_finished: "2026-03-01", reread: true },
      { title: "No date", status: "read" },
      { title: "Wanted", status: "want_to_read" },
      { title: "Bad cover", status: "reading", cover_url: "javascript:alert(1)" },
      { title: "", status: "read", date_finished: "2026-01-01" },
      "not a book",
    ],
  });
  assert.deepEqual(goals, { 2026: 52 });
  assert.deepEqual(
    books.map((b) => b.id),
    ["dune", "dune-2026", "bad-cover"]
  );
  assert.equal(books[0].coverSource, "https://covers.openlibrary.org/b/id/1-L.jpg");
  assert.deepEqual(books[0].review, ["Great."]);
  assert.equal(books[1].reread, true);
  assert.equal(books[2].status, "reading");
  assert.equal(books[2].coverSource, undefined);
  assert.equal(warnings.length, 6);
});

test("the real books.json passes without warnings", async () => {
  const raw = JSON.parse(await readFile(new URL("../books.json", import.meta.url), "utf8"));
  const { books, warnings } = normalizeLibrary(raw);
  assert.deepEqual(warnings, []);
  assert.equal(books.length, raw.books.length);
});

test("imageInfo reads sizes and rejects non-images", () => {
  const png = Buffer.alloc(32);
  png.writeUInt32BE(0x89504e47, 0);
  png.writeUInt32BE(300, 16);
  png.writeUInt32BE(450, 20);
  assert.deepEqual(imageInfo(png), { type: "png", width: 300, height: 450 });

  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0xc2, 0x01, 0x2c, 0x03, 0, 0, 0, 0]);
  assert.deepEqual(imageInfo(jpg), { type: "jpg", width: 300, height: 450 });

  assert.equal(imageInfo(Buffer.from("<html><script>alert(1)</script></html>")), null);
});

test("the BookOrbit sync keeps reviews on books it updates", async () => {
  const { mergeBooks } = await import("./bookorbit-sync.mjs");
  const site = [
    { title: "Dune", author: "Frank Herbert", status: "read", date_finished: "2026-01-04", rating: 4, source: "bookorbit", review: "Mine." },
    { title: "Emma", author: "Jane Austen", status: "reading", date_started: "2026-02-01", review: "Hand-added." },
  ];
  const orbit = [
    { title: "Dune", author: "Frank Herbert", status: "read", date_finished: "2026-01-05", rating: 5, source: "bookorbit" },
    { title: "Emma", author: "Jane Austen", status: "read", date_finished: "2026-03-01", rating: 4, source: "bookorbit" },
  ];
  const { books } = mergeBooks(site, orbit);
  assert.equal(books.find((b) => b.title === "Dune").review, "Mine.");
  assert.equal(books.find((b) => b.title === "Dune").date_finished, "2026-01-05");
  assert.equal(books.find((b) => b.title === "Emma").review, "Hand-added.");
  assert.equal(books.find((b) => b.title === "Emma").status, "read");
});

test("books listed as hidden are never synced in", async () => {
  const { isHidden } = await import("./bookorbit-sync.mjs");
  const { allHidden, applySettings, loadSettings } = await import("./apply-settings.mjs");
  const raw = JSON.parse(await readFile(new URL("../books.json", import.meta.url), "utf8"));
  const { settings } = await loadSettings(new URL("..", import.meta.url).pathname);
  const hidden = allHidden(raw, settings);
  assert.ok(isHidden({ title: "The Count of Monte Cristo", author: "Alexandre Dumas" }, hidden));
  assert.ok(!isHidden({ title: "The Shadow of the Wind", author: "Carlos Ruiz Zafón" }, hidden));
  // Books hidden in the editor stay in books.json (so unhiding brings them
  // back) but never reach the built site.
  assert.ok(!applySettings(raw, settings).books.some((b) => isHidden(b, hidden)));
});

test("cover files must be saved BookOrbit covers inside the repository", () => {
  assert.equal(cleanCoverFile("covers/bookorbit/12-abc.jpg"), "covers/bookorbit/12-abc.jpg");
  for (const bad of ["../books.json", "covers/bookorbit/../../x.jpg", "/etc/passwd", "covers/bookorbit/12-abc.svg", 5])
    assert.equal(cleanCoverFile(bad), null, String(bad));
});

test("Goodreads links only go to Goodreads book or search pages", () => {
  assert.equal(cleanGoodreadsUrl("https://www.goodreads.com/book/show/13496"), "https://www.goodreads.com/book/show/13496");
  assert.equal(cleanGoodreadsUrl("http://goodreads.com/book/isbn/9780553588484"), "https://www.goodreads.com/book/isbn/9780553588484");
  assert.equal(
    cleanGoodreadsUrl("https://www.goodreads.com/search?q=The%20Castle%20Franz%20Kafka"),
    "https://www.goodreads.com/search?q=The%20Castle%20Franz%20Kafka"
  );
  for (const bad of [
    "javascript:alert(1)",
    "https://www.goodreads.com.evil.test/book/show/1",
    "https://evil.test/?https://www.goodreads.com/book/show/1",
    "https://www.goodreads.com/user/show/1",
    "https://user@www.goodreads.com/book/show/1",
  ])
    assert.equal(cleanGoodreadsUrl(bad), null, bad);
  // Anything odd in a search is percent-encoded, so it stays plain text.
  assert.equal(
    cleanGoodreadsUrl('https://www.goodreads.com/search?q=<script>"'),
    "https://www.goodreads.com/search?q=%3Cscript%3E%22"
  );
});

test("normalizeLibrary passes the cover file and Goodreads link through", () => {
  const { books } = normalizeLibrary({
    books: [
      {
        title: "Dune",
        author: "Frank Herbert",
        status: "read",
        date_finished: "2025-01-01",
        cover_file: "covers/bookorbit/3-v1.jpg",
        cover_url: "https://covers.openlibrary.org/b/id/1-L.jpg",
        goodreads_url: "https://www.goodreads.com/book/show/234225",
      },
    ],
  });
  assert.equal(books[0].coverFile, "covers/bookorbit/3-v1.jpg");
  assert.equal(books[0].coverSource, undefined, "the saved file wins");
  assert.equal(books[0].goodreads, "https://www.goodreads.com/book/show/234225");
});

test("the Up next list keeps only safe fields and stops at the limit", () => {
  const { upNext, warnings } = normalizeUpNext(
    [
      { title: "Piranesi", author: "Susanna Clarke", page_count: 272, genre: ["Fantasy"], cover_url: "https://evil.example/x.jpg", goodreads_url: "https://www.goodreads.com/book/show/50202953", status: "read", rating: 5 },
      { title: "" },
      { title: "The Hobbit", author: "J.R.R. Tolkien" },
      { title: "Third", author: "X" },
    ],
    2
  );
  assert.deepEqual(upNext, [
    { title: "Piranesi", author: "Susanna Clarke", pages: 272, genres: ["Fantasy"], goodreads: "https://www.goodreads.com/book/show/50202953" },
    { title: "The Hobbit", author: "J.R.R. Tolkien" },
  ]);
  assert.ok(warnings.some((w) => w.includes("not allowed")));
});

test("synopsis and series are checked like every other field", () => {
  const extra = { synopsis: "One <b>\u0007\n\nTwo", series: "Dune", series_number: 2 };
  const { books } = normalizeLibrary({ books: [
    { title: "A", status: "read", date_finished: "2026-01-01", ...extra },
    { title: "B", status: "read", date_finished: "2026-01-02", synopsis: ["no"], series: { x: 1 }, series_number: 1 },
    { title: "C", status: "read", date_finished: "2026-01-03", synopsis: "x".repeat(9000), series: "S", series_number: 1.5 },
  ] });
  assert.deepEqual(books[0].synopsis, ["One <b>", "Two"]);
  assert.deepEqual(books[0].series, { name: "Dune", n: 2 });
  assert.equal(books[1].synopsis, undefined);
  assert.equal(books[1].series, undefined);
  assert.ok(books[2].synopsis[0].length <= 2200);
  assert.deepEqual(books[2].series, { name: "S" });
  assert.deepEqual(normalizeUpNext([{ title: "D", ...extra }]).upNext[0].synopsis, ["One <b>", "Two"]);
});
