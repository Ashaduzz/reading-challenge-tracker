// Turns a publisher's description of a book into a short plain-text synopsis.
//
// Descriptions arrive as HTML (BookOrbit, Apple Books) or Markdown (Open
// Library), and wrap the actual story in sales copy: "#1 New York Times
// bestseller", press quotes, "now a Netflix series", notes about other
// editions and lists of the author's other books. cleanSynopsis() keeps the
// paragraphs about the book itself. When nothing would be left it keeps the
// text as it came, so a book never loses its synopsis to a rule here.
//
// The result is plain text with a blank line between paragraphs. The build
// checks it again (site-data.mjs) and the page only writes it as text.

import { LIMITS } from "./site-data.mjs";

export const SYNOPSIS_LIMIT = LIMITS.synopsis;
const MIN_LENGTH = 80;

const ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  mdash: "—", ndash: "–", hellip: "…", bull: "•", middot: "·",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", trade: "™", reg: "®", copy: "©",
  eacute: "é", egrave: "è", ecirc: "ê", aacute: "á", agrave: "à", acirc: "â", auml: "ä",
  iacute: "í", iuml: "ï", oacute: "ó", ocirc: "ô", ouml: "ö", uacute: "ú", uuml: "ü",
  ntilde: "ñ", ccedil: "ç", szlig: "ß", aelig: "æ",
};

function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (whole, code) => {
    if (code[0] !== "#") return ENTITIES[code.toLowerCase()] ?? whole;
    const n = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return n > 31 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : " ";
  });
}

// HTML or Markdown to a list of plain-text paragraphs.
export function toParagraphs(source) {
  const text = decodeEntities(
    String(source ?? "")
      .replace(/\r\n?/g, "\n")
      .replace(/\u00ad/g, "")
      .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/?(p|div|ul|ol|li|h[1-6]|blockquote|hr)\b[^>]*>/gi, "\n\n")
      // A tag starts with a letter, so "x < 3" is left alone.
      .replace(/<\/?[a-z][^>]*>/gi, "")
  );
  return (
    text
      // Markdown: links, bold, italics, headings.
      .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
      .replace(/\[([^\]\n]+)\]\[\d+\]/g, "$1")
      .replace(/^\s*\[\d+\]:.*$/gm, "")
      .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, "$2")
      .replace(/(^|[^\w*])\*(?=\S)([^*\n]*\S)\*(?!\w)/g, "$1$2")
      .replace(/(^|\W)_(?=\S)([^_\n]*\S)_(?!\w)/g, "$1$2")
      .replace(/^#{1,6}\s+/gm, "")
      .split(/\n\s*\n/)
      .map((p) => p.replace(/\s+/g, " ").trim())
      .filter((p) => /[\p{L}\p{N}]/u.test(p) || /^[-_=*]{4,}$/.test(p))
  );
}

// Everything from here on is about other books or what the papers said.
const STOP = [
  /^(advance |more |critical )?(praise|acclaim) for\b/i,
  /^[-_=*]{4,}$/,
  /^(also )?contain(s|ed in)\b.{0,20}:?$/i,
  /^(other|more) (\S+ ){0,3}(books|novels|titles) by\b/i,
  /^(also by|by the same author)\b/i,
];

// Paragraphs that say nothing about the story, whatever their length.
const DROP = [
  /^(#\s?1 )?((the )?new york times|national|international|usa today|sunday times|instant)\b[\w #]* bestseller\b/i,
  /^coming soon\b/i,
  /\bhas been the leading publisher\b/i,
  /\b(audiobook|narrated by|human-narrated)\b/i,
  /^written by [^.]+\.?$/i,
  /\bdigital rights management\b/i,
  /^this description comes from\b/i,
  /^(©|copyright\b|(--|—) ?from\b)/i,
  /^(named|selected as|one of) .{0,40}\bbest books?\b/i,
  /\bmost anticipated books?\b/i,
  /^[^.]{0,80}\bwas born (in|on)\b/i,
  /^(the )?(first|second|third|fourth|fifth|sixth|seventh|\d+(st|nd|rd|th)) (book|volume) in\b[^.]{0,120}$/i,
];

// Sales copy, only when the paragraph is short. A longer one that mentions a
// prize usually tells the story as well.
const SHORT = 260;
const DROP_SHORT = [
  /\b(alternat(e|ive) cover|cover edition|ISBN)\b/i,
  /^from the .{0,30}\bedition\.?$/i,
  /^this .{0,40}\bedition\b/i,
  /^a (penguin|vintage|modern library|signet|bantam)\b.{0,20}\bclassics?\b\.?$/i,
  /\bbest-?sell(er|ers|ing)\b/i,
  /\b(prize|award)\b/i,
  /\b(best|great)\b.{0,30}\b(books?|novels?) of (the|all|\d)/i,
  /\bbook club\b/i,
  /\b(netflix|hbo|motion picture|major film|tv series)\b/i,
  /\b(publishers weekly|kirkus|booklist|library journal|romantic times|starred review)\b/i,
  /\bgeorge r\. ?r\. martin (says|has described|calls)\b/i,
  /^don[’']t miss\b/i,
  // "Read the whole series! STEELHEART • FIREFIGHT • CALAMITY"
  /\p{Lu}{3,} • \p{Lu}{3,}/u,
  /\byou might like\b/i,
  /\b(also|now) available\b|\bavailable now\b/i,
  /\b(get|download|order|buy) your copy\b/i,
];
// “A wonderful book.”—Some Newspaper
const PRESS_QUOTE = /^["“'‘][\s\S]+["”'’]\s*(—|–|--?)\s*[^"“”]{2,90}$/;

function isAllCaps(text) {
  const letters = text.match(/\p{L}/gu) || [];
  return letters.length > 11 && letters.filter((c) => c !== c.toLowerCase()).length / letters.length > 0.7;
}

function isFiller(p) {
  if (isAllCaps(p) || PRESS_QUOTE.test(p) || DROP.some((r) => r.test(p))) return true;
  // "In Oathbringer, the third volume of the bestselling ..." opens the story.
  if (p.length > SHORT || /^In [\p{Lu}]/u.test(p)) return false;
  return DROP_SHORT.some((r) => r.test(p));
}

const lengthOf = (paras) => paras.reduce((n, p) => n + p.length, 0);

// Whole paragraphs up to the limit; a first paragraph that is too long on
// its own is cut after a full sentence.
function fit(paras, max) {
  const kept = [];
  let left = max;
  for (const p of paras) {
    if (p.length <= left) {
      kept.push(p);
      left -= p.length;
      continue;
    }
    if (kept.length && max - left >= max / 3) break;
    const cut = p.slice(0, left);
    const end = Math.max(...[...cut.matchAll(/[.!?…]["”’)]?(?=\s)/g)].map((m) => m.index + m[0].length), 0);
    if (end >= MIN_LENGTH) kept.push(cut.slice(0, end));
    else if (!kept.length) kept.push(`${cut.slice(0, cut.lastIndexOf(" ", max - 1)).trimEnd()}…`);
    break;
  }
  return kept;
}

// The site is in English, and some editions come with a description in
// another language. About a third of English prose is these small words.
const COMMON = new Set(
  "the a an and or but of to in on at by for from with as is are was were be been has have had he she it they his her its their him them who that this which not when where what into one all".split(" ")
);
export function looksEnglish(text) {
  const words = String(text).toLowerCase().match(/\p{L}+/gu) || [];
  return words.length > 0 && words.filter((w) => COMMON.has(w)).length / words.length >= 0.2;
}

// A description as a synopsis: plain text, or null when there is nothing
// usable in it (empty, or not in English).
export function cleanSynopsis(source, max = SYNOPSIS_LIMIT) {
  let paras = toParagraphs(source).map((p) => p.replace(/\s*(\((back cover|(from the )?publisher)\)|(--|—) ?(back cover|book jacket|publisher)\.?)\s*$/i, ""));
  const stop = paras.findIndex((p, i) => i > 0 && STOP.some((r) => r.test(p)));
  if (stop !== -1) paras = paras.slice(0, stop);
  paras = paras.filter((p) => !/^[-_=*]{4,}$/.test(p));
  const story = paras.filter((p) => !isFiller(p));
  const text = fit(lengthOf(story) >= MIN_LENGTH ? story : paras, max).join("\n\n");
  return text && looksEnglish(text) ? text : null;
}
