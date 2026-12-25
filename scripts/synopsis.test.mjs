import assert from "node:assert/strict";
import test from "node:test";

import { cleanSynopsis, looksEnglish, SYNOPSIS_LIMIT, toParagraphs } from "./synopsis.mjs";

const STORY = "Young Fitz is the bastard son of the noble Prince Chivalry, raised in the shadow of the royal court by his father's gruff stableman.";

test("HTML and Markdown become plain paragraphs", () => {
  assert.deepEqual(toParagraphs("<p>One <i>two</i></p><p>Three&nbsp;&#8212; &quot;four&quot;</p>"), ["One two", 'Three — "four"']);
  assert.deepEqual(toParagraphs("a<br>b<br /><br />c"), ["a b", "c"]);
  assert.deepEqual(toParagraphs("**Bold** and *soft* [link](https://x.test)\r\n\r\n2 * 3 < 7"), ["Bold and soft link", "2 * 3 < 7"]);
  assert.deepEqual(toParagraphs(null), []);
});

test("markup never survives as tags, and script bodies are dropped", () => {
  const text = cleanSynopsis(`<script>alert(1)</script>${STORY}<img src=x onerror=alert(1)>`);
  assert.equal(text, STORY);
});

test("sales copy, press quotes and edition notes are left out", () => {
  const source = [
    "<b>NEW YORK TIMES BESTSELLER • The first book in a trilogy</b>",
    "Alternate cover edition of ISBN 0553213695",
    "“Fantasy as it ought to be written.”—George R. R. Martin",
    "Now a Netflix series starring somebody",
    STORY,
    "“I will find him,” she said. “And then we will see.”",
    "Don’t miss the rest: SHIP OF MAGIC • MAD SHIP",
    "From the Paperback edition.",
    "Praise for the book",
    "It made me cry, and it made me laugh, and it is the one I would take with me to an island.",
  ].join("<br /><br />");
  assert.equal(cleanSynopsis(source), `${STORY}\n\n“I will find him,” she said. “And then we will see.”`);
});

test("a description that is all sales copy is kept rather than lost", () => {
  const only = "The award-winning novel about a son and the mother he writes to, and what it is to be from two places.";
  assert.equal(cleanSynopsis(only), only);
});

test("long text ends after a whole paragraph or sentence", () => {
  const paras = Array.from({ length: 30 }, () => STORY).join("\n\n");
  const text = cleanSynopsis(paras);
  assert.ok(text.replaceAll("\n\n", "").length <= SYNOPSIS_LIMIT);
  assert.ok(text.endsWith(STORY));
  assert.ok(cleanSynopsis(`${STORY} `.repeat(40)).endsWith("stableman."));
});

test("text in another language is not used", () => {
  assert.equal(looksEnglish("Ariel eftir Sylviu Plath á 60 ára útgáfuafmæli í ár en bókin kom fyrst út árið 1965"), false);
  assert.equal(cleanSynopsis("Una ladrona despierta la ciudad y el rey la persigue por todas partes sin descanso hasta el final."), null);
  assert.equal(cleanSynopsis(""), null);
});
