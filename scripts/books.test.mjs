import assert from "node:assert/strict";
import { test } from "node:test";

import { latestRating, oncePerBook, readsByBook, timesRead } from "../site/js/books.js";

const books = [
  { title: "Fool's Errand", author: "Robin Hobb", finished: "2026-08-28", rating: 4.5 },
  { title: "Dune", author: "Frank Herbert", finished: "2026-09-01", rating: 4 },
  { title: "Fool's Errand", author: "Robin Hobb", finished: "2026-12-27" },
];

test("a book read twice is one book with two reads, oldest first", () => {
  const reads = [...readsByBook(books).values()];
  assert.deepEqual(reads.map((r) => r.map((b) => b.finished)), [["2026-08-28", "2026-12-27"], ["2026-09-01"]]);
});

test("a list shows each book once, as its latest read", () => {
  assert.deepEqual(oncePerBook(books), [books[2], books[1]]);
});

test("a book's rating is from the latest read that has one", () => {
  assert.equal(latestRating([books[0], books[2]]), 4.5);
  assert.equal(latestRating([books[0], { ...books[2], rating: 5 }]), 5);
  assert.equal(latestRating([books[2]]), null);
});

test("how often a book was read, in words", () => {
  assert.equal(timesRead(2), "Read twice");
  assert.equal(timesRead(3), "Read 3 times");
});
