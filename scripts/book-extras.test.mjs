import assert from "node:assert/strict";
import { mkdtemp, readdir, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createHash } from "node:crypto";

import { COVER_DIR, enrichBooks, goodreadsUrl, pruneOrbitCovers } from "./book-extras.mjs";
import { goodreadsIdOf } from "./cover-lookup.mjs";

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
  const books = [{ title: "Old", author: "C. Writer", bookorbit_id: 4, cover_url: "https://covers.openlibrary.org/b/id/5-L.jpg" }];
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
  assert.equal(calls.length, 2, "one lookup per book");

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
