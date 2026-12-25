import assert from "node:assert/strict";
import { test } from "node:test";

import { chooseSetting, lineBreaks, packLanes } from "../site/js/fit.js";

// A stand-in for measuring: every letter 40px narrow and 55px wide at 100px.
const narrow = (t) => t.length * 40;
const wide = (t) => t.length * 55;
const set = (title, box) => chooseSetting(title, box, narrow, wide);

test("a title can break in two at any space", () => {
  assert.deepEqual(lineBreaks("Dune"), [["Dune"]]);
  assert.deepEqual(lineBreaks("Of Mice  and"), [["Of Mice and"], ["Of", "Mice and"], ["Of Mice", "and"]]);
});

test("a spine title is set whole and inside its spine", () => {
  for (const title of ["Dune", "Fool's Errand", "The Unabridged Journals of Sylvia Plath"]) {
    const box = { length: 190, thick: 30 };
    const s = set(title, box);
    assert.equal(s.lines.join(" "), title);
    assert.ok(s.width >= 62 && s.width <= 92, `${s.width}`);
    const perLetter = 40 + (15 * (s.width - 62)) / 30;
    for (const line of s.lines) assert.ok((line.length * perLetter * s.size) / 100 <= box.length, line);
    assert.ok(s.lines.length * s.size * 1.08 <= box.thick + 0.2);
  }
});

test("a long title only takes two lines when that makes it bigger", () => {
  assert.equal(set("The Unabridged Journals of Sylvia Plath", { length: 120, thick: 40 }).lines.length, 2);
  assert.equal(set("The Unabridged Journals of Sylvia Plath", { length: 120, thick: 12 }).lines.length, 1);
});

test("the subtitle goes when a title can't be read otherwise", () => {
  const s = set("Mistborn: The Very Secret History of the World", { length: 90, thick: 10 });
  assert.deepEqual(s.lines, ["Mistborn"]);
});

test("timeline titles stay on the page and never touch", () => {
  const rows = Array.from({ length: 50 }, (_, i) => ({ from: (i % 48) / 50, to: Math.min(1, (i % 48) / 50 + 0.03) }));
  rows.sort((a, b) => a.from - b.from);
  const labels = rows.map((_, i) => 60 + ((i * 37) % 140));
  for (const width of [288, 700, 1240]) {
    const places = packLanes(rows, labels, width);
    const boxes = places.map((p) => [p.lane, p.start, p.start + p.bar + 6 + p.label]);
    for (const [i, [lane, start, end]] of boxes.entries()) {
      assert.ok(start >= -0.01 && end <= width + 0.01, `${width}: ${start} to ${end}`);
      for (const [other, a, b] of boxes.slice(i + 1))
        assert.ok(other !== lane || b <= start || a >= end, `two titles overlap at ${width}`);
    }
  }
});
