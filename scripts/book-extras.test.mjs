import assert from "node:assert/strict";
import { mkdtemp, readdir, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createHash } from "node:crypto";

import { COVER_DIR, enrichBooks, goodreadsUrl, pruneOrbitCovers } from "./book-extras.mjs";
import { goodreadsIdOf } from "./cover-lookup.mjs";

// A book that needs nothing looked up.
const complete = { genre: ["Fantasy"], page_count: 300, synopsis: "Typed by hand." };

// A 600x900 PNG header is enough for the size check.
function png(width, height) {
  const buf = Buffer.alloc(64);
  buf.writeUInt32BE(0x89504e47, 0);
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

function fakeFetch(routes) {
  const calls = [];
  const impl = async (url) => {
    calls.push(String(url));
    for (const [pattern, reply] of routes) {
      if (String(url).includes(pattern)) {
        const body = typeof reply === "function" ? reply(url) : reply;
        if (Buffer.isBuffer(body))
          return { ok: true, status: 200, arrayBuffer: async () => body };
        return { ok: true, status: 200, json: async () => body };
      }
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  return { impl, calls };
}

// Shaped like BookOrbit's GET /api/v1/books/:id (no hasCover there).
const detail = (id, extra = {}) => ({
  id,
  coverSource: "extracted",
  coverVersion: "abc123",
  covers: { ebook: { width: 1600, height: 2400 } },
  providerIds: { goodreads: "13496" },
  isbn13: "9780553588484",
  ...extra,
});

const v = createHash("sha256").update("abc123").digest("hex").slice(0, 12);
const api = { baseUrl: "https://orbit.test", apiKey: "k" };

test("goodreadsUrl prefers the ID, then the ISBN, then a search", () => {
  assert.equal(goodreadsUrl({ id: "13496" }), "https://www.goodreads.com/book/show/13496");
  assert.equal(goodreadsUrl({ isbn: "978-0-553-58848-4" }), "https://www.goodreads.com/book/isbn/9780553588484");
  assert.equal(
    goodreadsUrl({ title: "The Castle", author: "Franz Kafka" }),
    "https://www.goodreads.com/search?q=The%20Castle%20Franz%20Kafka"
  );
  assert.equal(goodreadsIdOf("https://www.goodreads.com/book/show/822995.A_Clash_of_Kings"), "822995");
  assert.equal(goodreadsIdOf("javascript:alert(1)"), null);
});

test("covers: custom BookOrbit cover, then covers.json, then a high-res BookOrbit cover", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "extras-"));
  const { impl } = fakeFetch([["/cover?size=display", png(600, 900)]]);
  const pins = [{ title: "Pinned", author: "A. Writer", cover_url: "https://covers.openlibrary.org/b/id/1-L.jpg" }];
  const books = [
    { title: "Pinned", author: "A. Writer", bookorbit_id: 1, cover_url: "https://covers.openlibrary.org/b/id/9-L.jpg" },
    { title: "Pinned", author: "A. Writer", bookorbit_id: 2 },
    { title: "Plain", author: "B. Writer", bookorbit_id: 3, cover_url: "https://covers.openlibrary.org/b/id/9-L.jpg" },
  ];
  const details = new Map([
    [1, detail(1)],
    [2, detail(2, { coverSource: "custom" })],
    [3, detail(3)],
  ]);
  const changed = await enrichBooks(books, { details, pins, root, api, fetchImpl: impl });
  assert.equal(changed.length, 3);
  assert.equal(books[0].cover_url, pins[0].cover_url);
  assert.equal(books[0].cover_source, "covers.json");
  assert.equal(books[1].cover_file, `${COVER_DIR}/2-${v}.png`);
  assert.equal(books[1].cover_source, "bookorbit-custom");
  assert.equal(books[2].cover_file, `${COVER_DIR}/3-${v}.png`);
  assert.equal(books[2].cover_url, undefined);
  assert.equal(books[2].goodreads_url, "https://www.goodreads.com/book/show/13496");
  assert.deepEqual((await readdir(path.join(root, COVER_DIR))).sort(), [`2-${v}.png`, `3-${v}.png`]);

  // Second run: nothing to download, nothing changes.
  const again = fakeFetch([]);
  assert.equal((await enrichBooks(books, { details, pins, root, api, fetchImpl: again.impl })).length, 0);
  assert.deepEqual(again.calls, []);
});

test("a low-res BookOrbit cover doesn't replace a cover the book already has", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "extras-"));
  const { impl, calls } = fakeFetch([["/cover?size=display", png(400, 600)]]);
  const books = [{ title: "Old", author: "C. Writer", bookorbit_id: 4, ...complete, cover_url: "https://covers.openlibrary.org/b/id/5-L.jpg" }];
  const details = new Map([[4, detail(4, { covers: { ebook: { width: 600, height: 937 } } })]]);
  await enrichBooks(books, { details, root, api, fetchImpl: impl });
  assert.equal(books[0].cover_url, "https://covers.openlibrary.org/b/id/5-L.jpg");
  assert.deepEqual(calls, []);
});

test("books with nothing get an Open Library cover and link, else a search link", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "extras-"));
  const { impl, calls } = fakeFetch([
    [
      "title=Cytonic",
      { docs: [{ title: "Cytonic", author_name: ["Brandon Sanderson"], cover_i: 77, id_goodreads: ["59696074"], number_of_pages_median: 432 }] },
    ],
    ["title=Nothing", { docs: [] }],
  ]);
  const books = [
    { title: "Cytonic", author: "Brandon Sanderson", status: "read" },
    { title: "Nothing Here", author: "Nobody", status: "read" },
  ];
  await enrichBooks(books, { root, api, fetchImpl: impl });
  assert.equal(books[0].cover_url, "https://covers.openlibrary.org/b/id/77-L.jpg");
  assert.equal(books[0].goodreads_url, "https://www.goodreads.com/book/show/59696074");
  assert.equal(books[0].page_count, 432);
  assert.equal(books[1].goodreads_url, "https://www.goodreads.com/search?q=Nothing%20Here%20Nobody");
  assert.equal(books[1].cover_url, undefined);
  assert.equal(calls.filter((u) => u.includes("cover_i")).length, 2, "one cover lookup per book");
  assert.equal(calls.filter((u) => u.includes("description")).length, 2, "and one for the synopsis");
  assert.ok(!calls.some((u) => u.includes("editions") && u.includes("description")), "Open Library can't do both at once");
  assert.equal(calls.filter((u) => u.includes("itunes")).length, 2, "and one at Apple for what is still missing");

  // A link a book already has is kept, and no lookup is repeated for it.
  const again = fakeFetch([]);
  await enrichBooks(books, { root, api, fetchImpl: again.impl });
  assert.equal(books[1].goodreads_url, "https://www.goodreads.com/search?q=Nothing%20Here%20Nobody");
  assert.equal(again.calls.filter((u) => u.includes("Cytonic")).length, 0);
});

test("unused BookOrbit cover files are deleted", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "extras-"));
  await mkdir(path.join(root, COVER_DIR), { recursive: true });
  await writeFile(path.join(root, COVER_DIR, "1-old.jpg"), "x");
  await writeFile(path.join(root, COVER_DIR, "1-new.jpg"), "x");
  const removed = await pruneOrbitCovers([{ cover_file: `${COVER_DIR}/1-new.jpg` }], root);
  assert.deepEqual(removed, [`${COVER_DIR}/1-old.jpg`]);
  assert.deepEqual(await readdir(path.join(root, COVER_DIR)), ["1-new.jpg"]);
});

const PLOT = "The city of Vell has slept for a hundred years, and the girl who wakes it is a thief with nothing to lose and a debt to the king who is hunting her. ";
const TODAY = "2026-12-25";
const link = { goodreads_url: "https://www.goodreads.com/book/show/1", cover_url: "https://covers.openlibrary.org/b/id/5-L.jpg" };

test("synopsis and series come from BookOrbit and follow it, a typed synopsis stays", async () => {
  const { impl, calls } = fakeFetch([]);
  const books = [
    { title: "Vell", author: "A. Writer", bookorbit_id: 1, genre: ["Fantasy"], page_count: 300, ...link },
    { title: "Typed", author: "A. Writer", bookorbit_id: 2, ...complete, ...link },
  ];
  const info = (id, extra) => detail(id, { covers: {}, seriesName: "Vell Cycle", seriesIndex: "2", ...extra });
  const run = (description, extra) =>
    enrichBooks(books, {
      details: new Map([[1, info(1, { description, ...extra })], [2, info(2, { description })]]),
      fetchImpl: impl,
      today: TODAY,
    });
  await run(`<b>#1 <i>New York Times</i> Bestseller</b><br /><br />${PLOT}<i>Nobody</i> &amp; nothing helps.`);
  assert.equal(books[0].synopsis, `${PLOT}Nobody & nothing helps.`);
  assert.equal(books[0].synopsis_source, "bookorbit");
  assert.deepEqual([books[0].series, books[0].series_number], ["Vell Cycle", 2]);
  assert.equal(books[1].synopsis, "Typed by hand.");
  assert.equal(books[1].synopsis_source, undefined);

  assert.deepEqual(await run(`${PLOT}Nobody & nothing helps.`), [], "nothing changes when BookOrbit's text means the same");
  await run(`${PLOT}Changed.`, { seriesIndex: "2.5" });
  assert.equal(books[0].synopsis, `${PLOT}Changed.`);
  assert.equal(books[0].series_number, undefined);
  await run("", { seriesName: null });
  assert.equal(books[0].synopsis, `${PLOT}Changed.`, "an empty description never wipes one");
  assert.equal(books[0].series, undefined);
  assert.deepEqual(calls, []);
});

test("a book BookOrbit doesn't have gets its synopsis and genre elsewhere, only for the same book", async () => {
  const { impl, calls } = fakeFetch([
    ["title=Vell", { docs: [{ title: "Vell Boxed Set", author_name: ["Ann Writer"], description: PLOT.repeat(3) }, { title: "Vell", author_name: ["Ann Writer"], description: { value: "A thief and the king who is hunting her in the city of Vell, and that is all there is to it." } }] }],
    ["itunes.apple.com", { results: [
      { trackName: "Vell and After", artistName: "Ann Writer", description: `${PLOT.repeat(2)}Wrong book.`, genres: ["Books", "Romance"] },
      { trackName: "Vell", artistName: "Ann Writer", description: "Una ladrona despierta la ciudad de Vell y el rey la persigue por todas partes, sin descanso ni piedad, hasta el final de la historia.".repeat(3), genres: ["Books"] },
      { trackName: "Vell", artistName: "Ann Writer", description: `<p>${PLOT.repeat(2)}</p>`, genres: ["Books", "Epic Fantasy"] },
    ] }],
  ]);
  const books = [{ title: "Vell", author: "Ann Writer", ...link }];
  await enrichBooks(books, { fetchImpl: impl, today: TODAY });
  assert.equal(books[0].synopsis, PLOT.repeat(2).trim());
  assert.equal(books[0].synopsis_source, "apple");
  assert.deepEqual(books[0].genre, ["Fantasy"]);

  // The page count wasn't found anywhere, so it is tried again a week later.
  assert.equal(books[0].details_checked, TODAY);
  const before = calls.length;
  await enrichBooks(books, { fetchImpl: impl, today: "2026-12-31" });
  assert.equal(calls.length, before);
  await enrichBooks(books, { fetchImpl: impl, today: "2027-01-01" });
  assert.ok(calls.length > before);
});

test("BookOrbit's synopsis takes over from one found elsewhere", async () => {
  const books = [{ title: "Vell", author: "Ann Writer", bookorbit_id: 1, ...complete, synopsis_source: "apple", details_checked: TODAY, ...link }];
  await enrichBooks(books, { details: new Map([[1, detail(1, { covers: {}, description: PLOT })]]), fetchImpl: fakeFetch([]).impl, today: TODAY });
  assert.equal(books[0].synopsis, PLOT.trim());
  assert.equal(books[0].synopsis_source, "bookorbit");
  assert.equal(books[0].details_checked, undefined);
});
