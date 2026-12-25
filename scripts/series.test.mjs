import assert from "node:assert/strict";
import { test } from "node:test";

import { applySeries, cleanSeries } from "./series.mjs";

test("series entries are cleaned and matched by title and author", () => {
  const entries = cleanSeries([
    { name: "Mistborn", author: "Brandon Sanderson", books: [{ title: "The Final Empire", n: 1 }, { title: "Mistborn: Secret History" }, { title: "", n: 2 }, { title: "Bad number", n: 1.5 }] },
    { name: "", author: "Nobody", books: [{ title: "Dropped", n: 1 }] },
    "junk",
  ]);
  assert.equal(entries.length, 3);
  assert.equal(entries.find((e) => e.title === "Bad number").n, null);

  const books = applySeries(
    [
      { title: "The Final Empire", author: "Brandon Sanderson" },
      { title: "Mistborn: Secret History", author: "Brandon Sanderson" },
      { title: "The Final Empire", author: "Someone Else" },
      { title: "Elantris", author: "Brandon Sanderson" },
    ],
    entries
  );
  assert.deepEqual(books[0].series, { name: "Mistborn", n: 1 });
  assert.deepEqual(books[1].series, { name: "Mistborn" });
  assert.equal(books[2].series, undefined);
  assert.equal(books[3].series, undefined);
});

test("a series from BookOrbit is kept, under series.json's name for the same set", () => {
  const entries = cleanSeries([{ name: "Mistborn", author: "Brandon Sanderson", books: [{ title: "The Final Empire", n: 1 }] }]);
  const books = applySeries(
    [
      { title: "A New One", author: "Brandon Sanderson", series: { name: "The Mistborn Saga", n: 8 } },
      { title: "The Final Empire", author: "Brandon Sanderson", series: { name: "The Mistborn Saga", n: 1 } },
      { title: "Hyperion", author: "Dan Simmons", series: { name: "Hyperion Cantos", n: 1 } },
    ],
    entries
  );
  assert.deepEqual(books.map((b) => b.series), [
    { name: "Mistborn", n: 8 },
    { name: "Mistborn", n: 1 },
    { name: "Hyperion Cantos", n: 1 },
  ]);
});
