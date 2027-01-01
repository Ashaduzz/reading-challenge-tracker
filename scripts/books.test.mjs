import assert from "node:assert/strict";
import { test } from "node:test";

import { latestRating, oncePerBook, readsByBook, timesRead, wrapIsOut, wrapUp } from "../site/js/books.js";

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

test("a year's wrap-up is out from 31 December to 6 January", () => {
  assert.equal(wrapIsOut("2026", "2026-12-30"), false);
  assert.equal(wrapIsOut("2026", "2026-12-31"), true);
  assert.equal(wrapIsOut("2026", "2027-01-06"), true);
  assert.equal(wrapIsOut("2026", "2027-01-07"), false);
  assert.equal(wrapIsOut("2027", "2027-01-01"), false);
});

test("a wrap-up counts every read and shows each book once", () => {
  const data = { books, goals: { 2026: 2 } };
  const w = wrapUp(data, "2026", "2026-12-31");
  assert.equal(w.count, 3);
  assert.equal(w.books.length, 2);
  assert.equal(w.rereads, 1);
  assert.equal(w.reachedOn, "2026-09-01");
  assert.deepEqual(w.busiest, { month: 7, count: 1 }); // the first of the tied months
  assert.equal(w.topAuthor.name, "Robin Hobb");
  assert.equal(w.topAuthor.books.length, 1);
  assert.deepEqual(w.fiveStars, []);
});

test("a year with nothing finished has no wrap-up", () => {
  assert.equal(wrapUp({ books, goals: {} }, "2024", "2026-12-31"), null);
});

test("there is no wrap-up outside its week", () => {
  assert.equal(wrapUp({ books, goals: {} }, "2026", "2026-12-30"), null);
  assert.equal(wrapUp({ books, goals: {} }, "2026", "2027-01-07"), null);
});
