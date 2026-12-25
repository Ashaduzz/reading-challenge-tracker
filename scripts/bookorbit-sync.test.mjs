import assert from "node:assert/strict";
import test from "node:test";

import {
  addedDetailsFrom,
  applyHistory,
  fetchAllBooks,
  fetchReadingHistory,
  genresOf,
  mergeBooks,
  sameBook,
  sameBooks,
  toLocalDate,
  toSiteBook,
  upNextFrom,
} from "./bookorbit-sync.mjs";

const opts = { today: "2026-12-01", timeZone: "America/Edmonton" };

function orbit(title, authors, readStatus, extra = {}) {
  return { title, authors, readStatus, ...extra };
}

test("rated but unread books are never added", () => {
  for (const status of [
    "unread",
    "want_to_read",
    "on_hold",
    "abandoned",
    "skimmed",
    null,
  ]) {
    const item = orbit("Piranesi", ["Susanna Clarke"], status && { status }, {
      rating: 4.5,
    });
    assert.equal(toSiteBook(item, opts), null, String(status));
  }
  assert.equal(
    toSiteBook(
      orbit("Piranesi", ["Susanna Clarke"], undefined, { rating: 5 }),
      opts
    ),
    null
  );
});

test("a read book carries its dates and rating", () => {
  const book = toSiteBook(
    orbit(
      "Piranesi",
      [{ name: "Susanna Clarke" }],
      {
        status: "read",
        startedAt: "2026-11-20T15:00:00.000Z",
        finishedAt: "2026-12-02T03:00:00.000Z",
      },
      {
        ratingExact: 4.5,
        rating: 5,
        genres: ["Fantasy", "Fiction", "Mystery"],
        pageCount: 272,
      }
    ),
    opts
  );
  assert.deepEqual(book, {
    title: "Piranesi",
    author: "Susanna Clarke",
    status: "read",
    date_started: "2026-11-20",
    date_finished: "2026-12-01", // 03:00 UTC is still Dec 1 in Edmonton
    rating: 4.5,
    genre: ["Fantasy"],
    page_count: 272,
    source: "bookorbit",
  });
});

test("a currently reading book has no rating and no progress", () => {
  const book = toSiteBook(
    orbit(
      "Piranesi",
      ["Susanna Clarke"],
      { status: "reading", startedAt: "2026-11-28" },
      {
        rating: 4,
        progress: 0.4,
      }
    ),
    opts
  );
  assert.equal(book.status, "reading");
  assert.equal(book.date_started, "2026-11-28");
  assert.equal(book.rating, undefined);
  assert.equal(book.progress, undefined);
  assert.equal(book.date_finished, undefined);
});

test("a read book with no finish date uses today", () => {
  const book = toSiteBook(
    orbit("Piranesi", ["Susanna Clarke"], { status: "read" }),
    opts
  );
  assert.equal(book.date_finished, "2026-12-01");
});

test("matching ignores punctuation, subtitles and initials", () => {
  assert.ok(
    sameBook(
      { title: "A Game of Thrones", author: "George R.R. Martin" },
      {
        title: "A Game of Thrones: A Song of Ice and Fire",
        author: "George R. R. Martin",
      }
    )
  );
  assert.ok(
    sameBook(
      { title: "The Final Empire", author: "Brandon Sanderson" },
      { title: "Mistborn: The Final Empire", author: "Brandon Sanderson" }
    )
  );
  assert.ok(
    !sameBook(
      { title: "The Final Empire", author: "Brandon Sanderson" },
      { title: "The Well of Ascension", author: "Brandon Sanderson" }
    )
  );
  assert.ok(
    !sameBook(
      { title: "Mistborn: Secret History", author: "Brandon Sanderson" },
      { title: "Mistborn: The Hero of Ages", author: "Brandon Sanderson" }
    )
  );
  assert.ok(
    !sameBook(
      { title: "Emma", author: "Jane Austen" },
      { title: "Persuasion", author: "Jane Austen" }
    )
  );
});

test("merge adds new books and copies BookOrbit's values onto hand-added ones", () => {
  const site = [
    {
      title: "The Way of Kings",
      author: "Brandon Sanderson",
      status: "read",
      date_finished: "2025-01-23",
      rating: 5,
    },
    {
      title: "The Lies of Locke Lamora",
      author: "Scott Lynch",
      status: "reading",
      date_started: "2026-11-26",
    },
  ];
  const orbitBooks = [
    {
      title: "The Way of Kings",
      author: "Brandon Sanderson",
      status: "read",
      date_finished: "2026-03-01",
      rating: 3,
      source: "bookorbit",
    },
    {
      title: "The Lies of Locke Lamora",
      author: "Scott Lynch",
      status: "read",
      date_finished: "2026-11-30",
      rating: 4.5,
      source: "bookorbit",
    },
    {
      title: "Piranesi",
      author: "Susanna Clarke",
      status: "read",
      date_finished: "2026-11-29",
      rating: 4,
      source: "bookorbit",
    },
    {
      title: "Circe",
      author: "Madeline Miller",
      status: "reading",
      date_started: "2026-11-30",
      source: "bookorbit",
    },
  ];
  const result = mergeBooks(site, orbitBooks);

  assert.deepEqual(
    result.books[0],
    { ...site[0], date_finished: "2026-03-01", rating: 3 },
    "hand-added book follows BookOrbit's date and rating"
  );
  assert.equal(result.books[1].status, "read");
  assert.equal(result.books[1].date_finished, "2026-11-30");
  assert.equal(result.books[1].date_started, "2026-11-26");
  assert.equal(result.books[1].rating, 4.5);
  assert.deepEqual(
    result.added.map((b) => b.title),
    ["Piranesi", "Circe"]
  );
  assert.equal(result.books.length, 4);
  assert.equal(site[1].status, "reading", "input not mutated");

  const again = mergeBooks(result.books, orbitBooks);
  assert.equal(
    again.added.length +
      again.finished.length +
      again.updated.length +
      again.removed.length,
    0,
    "second run changes nothing"
  );
});

test("a currently reading book the sync added is removed when dropped in BookOrbit", () => {
  const site = [
    {
      title: "Circe",
      author: "Madeline Miller",
      status: "reading",
      source: "bookorbit",
    },
    { title: "Pillars of the Earth", author: "Ken Follett", status: "reading" },
  ];
  const result = mergeBooks(site, []);
  assert.deepEqual(
    result.removed.map((b) => b.title),
    ["Circe"]
  );
  assert.deepEqual(
    result.books.map((b) => b.title),
    ["Pillars of the Earth"]
  );
});

test("dates: plain dates pass through, bad values become null", () => {
  assert.equal(toLocalDate("2026-05-04"), "2026-05-04");
  // A date picked in BookOrbit is stored as midnight UTC: keep the same day.
  assert.equal(toLocalDate("2026-11-30T00:00:00.000Z"), "2026-11-30");
  assert.equal(toLocalDate("not a date"), null);
  assert.equal(toLocalDate(null), null);
});

test("fetchAllBooks pages through the library with the API key", async () => {
  const calls = [];
  const pages = [
    {
      items: Array.from({ length: 100 }, (_, i) => ({ title: `B${i}` })),
      totalPages: 2,
    },
    { items: [{ title: "Last" }], totalPages: 2 },
  ];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init });
    const body = JSON.parse(init.body);
    return {
      ok: true,
      status: 200,
      json: async () => pages[body.pagination.page],
    };
  };
  const items = await fetchAllBooks("https://example.test", "k123", fakeFetch);
  assert.equal(items.length, 101);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, "https://example.test/api/v1/books/query");
  assert.equal(calls[0].init.headers["X-Api-Key"], "k123");

  const denied = async () => ({
    ok: false,
    status: 401,
    json: async () => ({}),
  });
  await assert.rejects(
    fetchAllBooks("https://example.test", "bad", denied),
    /refused the API key/
  );
});

test("genres come from the site's short list, not BookOrbit's first tag", () => {
  const g = (genres) => genresOf({ genres });
  assert.deepEqual(g(["Fantasy", "Fiction", "Short Stories", "Classics"]), [
    "Classics",
  ]);
  assert.deepEqual(g(["Adventure", "Fantasy", "High Fantasy", "Classics"]), [
    "Fantasy",
  ]);
  assert.deepEqual(g(["Fantasy", "Space Opera", "Sci-Fi & Fantasy"]), [
    "Science Fiction",
  ]);
  assert.deepEqual(
    g(["Fiction & Literature", "Nonfiction", "Memoir", "Classics"]),
    ["Nonfiction"]
  );
  assert.deepEqual(g(["Fantasy", "Historical Fiction", "Medieval", "Saga"]), [
    "Historical Fiction",
  ]);
  assert.deepEqual(g(["Fiction & Literature"]), ["Fiction"]);
  assert.deepEqual(g([]), []);
});

test("books the sync added follow later changes in BookOrbit", () => {
  const site = [
    {
      title: "Prince Caspian",
      author: "C.S. Lewis",
      status: "read",
      date_finished: "2026-11-30",
      rating: 5,
      genre: ["Fantasy"],
      source: "bookorbit",
    },
    {
      title: "Golden Son",
      author: "Pierce Brown",
      status: "reading",
      date_started: "2026-11-25",
      source: "bookorbit",
    },
    {
      title: "Dune",
      author: "Frank Herbert",
      status: "read",
      date_finished: "2026-02-01",
      rating: 5,
    },
  ];
  const orbitBooks = [
    {
      title: "Prince Caspian",
      author: "C.S. Lewis",
      status: "read",
      date_started: "2025-05-22",
      date_finished: "2025-05-28",
      rating: 5,
      source: "bookorbit",
    },
    {
      title: "Golden Son",
      author: "Pierce Brown",
      status: "read",
      date_started: "2026-11-25",
      date_finished: "2026-12-03",
      rating: 4,
      source: "bookorbit",
    },
    {
      title: "Dune",
      author: "Frank Herbert",
      status: "read",
      date_finished: "2025-06-01",
      rating: 3,
      source: "bookorbit",
    },
  ];
  const result = mergeBooks(site, orbitBooks);
  assert.deepEqual(
    result.updated.map((b) => b.title),
    ["Prince Caspian", "Dune"]
  );
  assert.deepEqual(
    result.finished.map((b) => b.title),
    ["Golden Son"]
  );
  assert.equal(result.books[0].date_started, "2025-05-22");
  assert.equal(result.books[0].date_finished, "2025-05-28");
  assert.deepEqual(result.books[0].genre, ["Fantasy"], "genre kept");
  assert.equal(result.books[1].status, "read");
  assert.equal(result.books[1].rating, 4);
  assert.equal(result.books[2].date_finished, "2025-06-01");
  assert.equal(result.books[2].rating, 3);
  assert.equal(result.books[2].source, undefined, "still hand-added");
  assert.equal(mergeBooks(result.books, orbitBooks).updated.length, 0);
});

test("a cover chosen in covers.json wins over the one in books.json", async () => {
  const { applyCoverOverrides } = await import("./cover-overrides.mjs");
  const overrides = [
    {
      title: "Anna Karenina",
      author: "Leo Tolstoy",
      cover_url: "https://example.com/anna.jpg",
    },
    {
      title: "The Secret History",
      author: "Donna Tartt",
      cover_url: "https://example.com/tartt.jpg",
    },
  ];
  const books = [
    { title: "Anna Karenina", author: "Leo Tolstoy" },
    {
      title: "Mistborn: Secret History",
      author: "Brandon Sanderson",
      cover_url: "https://example.com/old.jpg",
    },
    {
      title: "The Secret History",
      author: "Donna Tartt",
      cover_url: "https://example.com/tartt.jpg",
    },
  ];
  const changed = applyCoverOverrides(books, overrides);
  assert.equal(books[0].cover_url, "https://example.com/anna.jpg");
  // A different author's "Secret History" keeps its own cover.
  assert.equal(books[1].cover_url, "https://example.com/old.jpg");
  // Already right, so not reported as a change.
  assert.deepEqual(changed, [books[0]]);
});

test("a guessed finish date never replaces a real one", () => {
  const item = orbit("Dune", ["Frank Herbert"], { status: "read" }, { rating: 4 });
  const fromOrbit = toSiteBook(item, opts);
  assert.equal(fromOrbit.date_finished, opts.today);
  const site = [
    { title: "Dune", author: "Frank Herbert", status: "read", date_finished: "2025-06-01" },
  ];
  const result = mergeBooks(site, [fromOrbit]);
  assert.equal(result.books[0].date_finished, "2025-06-01");
  assert.equal(result.books[0].rating, 4);
});

test("a read book is never turned back into currently reading", () => {
  const site = [
    { title: "Dune", author: "Frank Herbert", status: "read", date_finished: "2025-06-01", rating: 5 },
  ];
  const reread = toSiteBook(
    orbit("Dune", ["Frank Herbert"], { status: "rereading", startedAt: "2026-12-01T00:00:00Z" }),
    opts
  );
  const result = mergeBooks(site, [reread]);
  assert.deepEqual(
    { ...result.books[0], bookorbit_id: undefined },
    { ...site[0], bookorbit_id: undefined }
  );
  assert.equal(result.added.length, 0);
});

test("a loose title match is neither copied over nor changed", () => {
  const site = [
    { title: "Mistborn: Secret History", author: "Brandon Sanderson", status: "read", date_finished: "2026-07-06", rating: 4.25 },
  ];
  const mistborn = toSiteBook(
    orbit("Mistborn", ["Brandon Sanderson"], { status: "read", finishedAt: "2024-01-01T00:00:00Z" }, { id: 7, rating: 5 }),
    opts
  );
  const result = mergeBooks(site, [mistborn]);
  assert.deepEqual(result.books, site);
  assert.equal(result.added.length + result.updated.length, 0);
});

test("BookOrbit's subtitle finds the book, and the link sticks after a rename", () => {
  const site = [
    { title: "The Final Empire", author: "Brandon Sanderson", status: "read", date_finished: "2026-06-11", rating: 4.25 },
  ];
  const item = orbit(
    "Mistborn",
    ["Brandon Sanderson"],
    { status: "read", finishedAt: "2026-06-12T00:00:00Z" },
    { id: 42, subtitle: "The Final Empire", ratingExact: 4.5 }
  );
  const first = mergeBooks(site, [toSiteBook(item, opts)]);
  assert.equal(first.books.length, 1);
  assert.equal(first.books[0].bookorbit_id, 42);
  assert.equal(first.books[0].rating, 4.5);
  assert.equal(first.books[0].date_finished, "2026-06-12");
  assert.equal(first.books[0].title, "The Final Empire", "site title kept");

  const renamed = toSiteBook({ ...item, title: "Final Empire (Mistborn 1)", subtitle: "", rating: 3, ratingExact: null }, opts);
  const second = mergeBooks(first.books, [renamed]);
  assert.equal(second.books.length, 1);
  assert.equal(second.books[0].rating, 3);
});

test("BookOrbit personal reviews come over but never replace a typed one", () => {
  const site = [
    { title: "Dune", author: "Frank Herbert", status: "read", date_finished: "2025-06-01", review: "Typed by hand." },
    { title: "Emma", author: "Jane Austen", status: "read", date_finished: "2025-06-02" },
  ];
  const dune = { ...toSiteBook(orbit("Dune", ["Frank Herbert"], { status: "read", finishedAt: "2025-06-01T00:00:00Z" }), opts), review: "From BookOrbit." };
  const emma = { ...toSiteBook(orbit("Emma", ["Jane Austen"], { status: "read", finishedAt: "2025-06-02T00:00:00Z" }), opts), review: "Loved it." };
  const result = mergeBooks(site, [dune, emma]);
  assert.equal(result.books[0].review, "Typed by hand.");
  assert.equal(result.books[1].review, "Loved it.");
  assert.equal(result.books[1].review_source, "bookorbit");

  // Cleared in BookOrbit (or publishing switched off): the copied one goes.
  const cleared = mergeBooks(result.books, [dune, { ...emma, review: null }]);
  assert.equal(cleared.books[1].review, undefined);
  assert.equal(cleared.books[0].review, "Typed by hand.");

  // Details not fetched this run: nothing changes.
  const { review, ...unknown } = emma;
  assert.equal(mergeBooks(result.books, [unknown]).books[1].review, "Loved it.");
});

test("books BookOrbit has under another status are linked for covers and links", async () => {
  const { linkOtherBooks } = await import("./bookorbit-sync.mjs");
  const books = [
    { title: "Cytonic", author: "Brandon Sanderson", status: "read" },
    { title: "Mistborn: Secret History", author: "Brandon Sanderson", status: "read" },
  ];
  const items = [
    { id: 5, title: "Cytonic", authors: ["Brandon Sanderson"], readStatus: { status: "unread" } },
    { id: 6, title: "Mistborn", authors: ["Brandon Sanderson"], readStatus: { status: "unread" } },
  ];
  const linked = linkOtherBooks(books, items);
  assert.deepEqual(linked.map((b) => b.title), ["Cytonic"]);
  assert.equal(books[0].bookorbit_id, 5);
  assert.equal(books[1].bookorbit_id, undefined);
});

test("up next takes want-to-read books, newest added first, and skips the rest", () => {
  const items = [
    orbit("Piranesi", ["Susanna Clarke"], { status: "want_to_read" }, { id: 1, addedAt: "2026-11-01T10:00:00Z", pageCount: 272 }),
    orbit("The Hobbit", ["J.R.R. Tolkien"], { status: "want_to_read" }, { id: 2, addedAt: "2026-12-01T10:00:00Z" }),
    orbit("Dune", ["Frank Herbert"], { status: "want_to_read" }, { id: 3, addedAt: "2026-12-05T10:00:00Z" }),
    orbit("Secret Book", ["Someone Else"], { status: "want_to_read" }, { id: 4 }),
    orbit("Read One", ["A. Writer"], { status: "read" }, { id: 5 }),
    orbit("Unread One", ["A. Writer"], { status: "unread" }, { id: 6 }),
  ];
  const list = upNextFrom(items, {
    siteBooks: [{ title: "Dune", author: "Frank Herbert" }],
    hidden: [{ title: "Secret Book", author: "Someone Else" }],
    previous: [{ title: "Piranesi", author: "Susanna Clarke", bookorbit_id: 1, cover_url: "https://covers.openlibrary.org/b/id/1-L.jpg" }],
  });
  assert.deepEqual(list.map((b) => b.title), ["The Hobbit", "Piranesi"]);
  assert.equal(list[1].page_count, 272);
  assert.equal(list[1].cover_url, "https://covers.openlibrary.org/b/id/1-L.jpg");
  assert.equal(upNextFrom(items, { limit: 1 }).length, 1);
});

// ---------------------------------------------------------------- rereads

const read = (id, bookId, startedOn, endedOn, rating = null) => ({ id, bookId, startedOn, endedOn, rating, ratingExact: null, outcome: "completed" });
const quest = (readStatus) => toSiteBook(orbit("Assassin's Quest", ["Robin Hobb"], readStatus, { id: 331, rating: 5 }), opts);
const questOnSite = (extra = {}) => ({
  title: "Assassin's Quest", author: "Robin Hobb", status: "read", date_started: "2026-08-07", date_finished: "2026-08-12", rating: 4, bookorbit_id: 331, ...extra,
});
const august = read(5, 331, "2026-08-07", "2026-08-12", 4);
const december = read(90, 331, "2026-12-12", "2026-12-21", 5);
const latest = { status: "read", startedAt: "2026-12-12T00:00:00Z", finishedAt: "2026-12-21T00:00:00Z" };
const sync = (site, orbitBook, history) => mergeBooks(site, applyHistory([orbitBook], history)).books[0];

test("a reread is added next to the original read, which keeps its dates", () => {
  for (const source of [undefined, "bookorbit"]) {
    const book = sync([questOnSite({ source })], quest(latest), [december, august]);
    assert.equal(book.date_started, "2026-08-07");
    assert.equal(book.date_finished, "2026-08-12");
    assert.equal(book.rating, 4);
    assert.deepEqual(book.rereads, [{ date_started: "2026-12-12", date_finished: "2026-12-21", rating: 5, bookorbit_read_id: 90 }]);
    // The next run changes nothing.
    assert.equal(mergeBooks([book], applyHistory([quest(latest)], [december, august])).updated.length, 0);
  }
});

test("a book a reread had already moved goes back to its first read", () => {
  const book = sync([questOnSite({ date_started: "2026-12-12", date_finished: "2026-12-21" })], quest(latest), [august, december]);
  assert.equal(book.date_finished, "2026-08-12");
  assert.equal(book.rereads.length, 1);
});

test("starting a reread leaves the finished read alone", () => {
  for (const source of [undefined, "bookorbit"]) {
    const rereading = { status: "rereading", startedAt: "2026-12-12T00:00:00Z" };
    assert.deepEqual(sync([questOnSite({ source })], quest(rereading), [august]), questOnSite({ source }));
    // The same when the finished read has no date in BookOrbit.
    assert.deepEqual(sync([questOnSite({ source })], quest(rereading), [read(5, 331, null, null)]), questOnSite({ source }));
  }
});

test("a reread deleted in BookOrbit goes, one typed by hand stays", () => {
  const typed = { date_finished: "2026-10-01" };
  const site = questOnSite({ rereads: [typed, { date_finished: "2026-12-21", bookorbit_read_id: 90 }] });
  assert.deepEqual(sync([site], quest(latest), [august]).rereads, [typed]);
});

test("a read without a finish date is not shown", () => {
  const book = sync([questOnSite()], quest(latest), [read(3, 331, null, null), august]);
  assert.equal(book.date_finished, "2026-08-12");
  assert.equal(book.rereads, undefined);
});

test("an earlier read added in BookOrbit takes the reread mark's place", () => {
  const book = sync([questOnSite({ reread: true })], quest(latest), [read(2, 331, "2019-01-01", "2019-02-01"), august]);
  assert.equal(book.date_finished, "2019-02-01");
  assert.equal(book.reread, undefined);
  assert.equal(book.rereads[0].date_finished, "2026-08-12");
});

test("a new book comes with its rereads, or none", () => {
  assert.equal(sync([], quest(latest), [august, december]).rereads.length, 1);
  assert.equal("rereads" in sync([], quest(latest), [august]), false);
});

test("fetchReadingHistory pages through every read and stops on errors", async () => {
  const all = Array.from({ length: 150 }, (_, i) => read(i + 1, i + 1, "2026-01-01", "2026-01-02"));
  const urls = [];
  const fake = async (url) => {
    urls.push(url);
    const q = new URL(url).searchParams;
    const at = Number(q.get("offset"));
    return Response.json({ items: all.slice(at, at + Number(q.get("limit"))), total: all.length });
  };
  assert.equal((await fetchReadingHistory("https://books.example", "key", fake)).length, 150);
  assert.equal(urls.length, 2);
  await assert.rejects(fetchReadingHistory("https://books.example", "key", async () => new Response("", { status: 500 })), /HTTP 500/);
  await assert.rejects(fetchReadingHistory("https://books.example", "key", async () => Response.json({})), /unknown shape/);
});

test("books typed into the editor get a place for found details, until the site has them", () => {
  const added = [{ title: "Piranesi", author: "Susanna Clarke", status: "read", rating: 5 }, { title: "Dune", author: "Frank Herbert", status: "read" }];
  const previous = [{ title: "Piranesi", author: "Susanna Clarke", synopsis: "A house.", synopsis_source: "apple" }, { title: "Gone", author: "X" }];
  assert.deepEqual(addedDetailsFrom(added, { siteBooks: [{ title: "Dune", author: "Frank Herbert" }], previous }), previous.slice(0, 1));
});

test("a book in Up next keeps the synopsis it already had", () => {
  const item = orbit("Outlander", ["Diana Gabaldon"], { status: "want_to_read" }, { id: 507 });
  const previous = [{ title: "Outlander", author: "Diana Gabaldon", bookorbit_id: 507, synopsis: "Two centuries.", synopsis_source: "bookorbit" }];
  assert.equal(upNextFrom([item], { previous })[0].synopsis, "Two centuries.");
});

test("a list only counts as changed when a value in it did", () => {
  assert.ok(sameBooks([{ title: "A", genre: ["X"] }], [{ genre: ["X"], title: "A" }]));
  assert.ok(!sameBooks([{ title: "A", genre: ["X"] }], [{ genre: ["Y"], title: "A" }]));
  assert.ok(!sameBooks([{ title: "A" }, { title: "B" }], [{ title: "B" }, { title: "A" }]));
});
