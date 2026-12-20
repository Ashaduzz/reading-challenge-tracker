// Working out facts from the book list: years, goals, pace, totals.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// "2025-01-23" -> a Date at local midnight, so it never shifts a day.
export function parseDay(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function formatDay(iso, { year = true, long = false } = {}) {
  const [y, m, d] = iso.split("-").map(Number);
  const month = (long ? MONTHS_LONG : MONTHS)[m - 1];
  return year ? `${month} ${d}, ${y}` : `${month} ${d}`;
}

export const monthName = (i, long = false) => (long ? MONTHS_LONG : MONTHS)[i];

export function todayIso(now = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function daysBetween(fromIso, toIso) {
  return Math.round((parseDay(toIso) - parseDay(fromIso)) / 86400000);
}

export const yearOf = (book) => (book.finished || "").slice(0, 4);

export const number = (n) => new Intl.NumberFormat("en").format(n);

export function plural(n, one, many = `${one}s`) {
  return `${number(n)} ${n === 1 ? one : many}`;
}

export function ratingText(r) {
  return Number.isInteger(r) ? `${r}` : r.toFixed(2).replace(/0$/, "");
}

// Years worth showing, newest first: any year with a finished book or a goal,
// plus the current year.
export function yearsOf(data, today) {
  const years = new Set(data.books.map(yearOf).filter(Boolean));
  for (const y of Object.keys(data.goals)) years.add(y);
  years.add(today.slice(0, 4));
  return [...years].sort().reverse();
}

export function defaultYear(data, today) {
  const current = today.slice(0, 4);
  const hasCurrent =
    data.goals[current] || data.books.some((b) => yearOf(b) === current);
  if (hasCurrent) return current;
  return yearsOf(data, today).find((y) => y < current) || current;
}

// Everything the year view shows.
export function yearStory(data, year, today) {
  const books = data.books.filter((b) => yearOf(b) === year);
  const goal = data.goals[year] || null;
  const current = today.slice(0, 4);
  const state = year < current ? "past" : year > current ? "future" : "current";
  const story = { year, books, goal, state, count: books.length };

  if (goal && books.length >= goal) story.reachedOn = books[goal - 1].finished;
  if (goal && state === "current") {
    const start = parseDay(`${year}-01-01`);
    const end = parseDay(`${Number(year) + 1}-01-01`);
    const share = (parseDay(today) - start) / (end - start);
    story.expected = Math.floor(goal * share);
    story.ahead = books.length - story.expected;
  }
  return story;
}

export function yearNumbers(books) {
  const rated = books.filter((b) => b.rating != null);
  const timed = books.filter((b) => b.started);
  const withPages = books.filter((b) => b.pages);
  const out = {
    pages: withPages.reduce((s, b) => s + b.pages, 0),
    averageRating: rated.length ? rated.reduce((s, b) => s + b.rating, 0) / rated.length : null,
    averageDays: timed.length
      ? timed.reduce((s, b) => s + daysBetween(b.started, b.finished) + 1, 0) / timed.length
      : null,
    longest: withPages.reduce((a, b) => (!a || b.pages > a.pages ? b : a), null),
    quickest: timed.reduce((a, b) => {
      const days = daysBetween(b.started, b.finished) + 1;
      return !a || days < a.days ? { book: b, days } : a;
    }, null),
  };

  const authors = new Map();
  for (const b of books) authors.set(b.author, (authors.get(b.author) || 0) + 1);
  const [topAuthor, topCount] = [...authors].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0] || [];
  out.topAuthor = topCount > 1 ? { name: topAuthor, count: topCount } : null;

  const genres = new Map();
  for (const b of books) {
    const g = b.genres?.[0] || "Other";
    genres.set(g, (genres.get(g) || 0) + 1);
  }
  out.genres = [...genres].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

  out.months = Array.from({ length: 12 }, () => []);
  for (const b of books) out.months[Number(b.finished.slice(5, 7)) - 1].push(b);
  return out;
}

// Jewel-toned bookcloth. Authors are given colours in order of how many of their
// books are on the shelf, so the biggest sets never share a colour; each
// title then shifts the shade a little, like a matched set from one binder.
const CLOTH = [
  [222, 52, 33], // sapphire
  [350, 56, 31], // garnet
  [158, 42, 24], // emerald
  [276, 34, 33], // amethyst
  [32, 56, 35], // bronze
  [188, 48, 26], // deep teal
  [330, 40, 29], // wine
  [236, 38, 30], // midnight blue
  [46, 44, 31], // old gold
  [14, 54, 33], // rust
  [252, 20, 37], // dusk violet
  [122, 28, 25], // forest
];

function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function assignCloth(books) {
  const counts = new Map();
  for (const b of books) counts.set(b.author, (counts.get(b.author) || 0) + 1);
  const order = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const byAuthor = new Map(order.map(([name], i) => [name, CLOTH[i % CLOTH.length]]));
  for (const b of books) {
    const [hue, sat, light] = byAuthor.get(b.author);
    const k = hash(b.title);
    const l = light + ((k % 9) - 4) * 1.1;
    const hh = hue + (((k >> 4) % 7) - 3) * 2;
    b.cloth = `hsl(${hh} ${sat}% ${l}%)`;
    b.clothDark = `hsl(${hh} ${sat}% ${Math.max(l - 9, 8)}%)`;
    // Spine shape: thickness from page count, a little height variety.
    b.spineWidth = Math.round(Math.min(46, Math.max(15, (b.pages || 320) / 23)));
    b.spineHeight = 0.8 + ((k >> 8) % 21) / 100;
  }
}

// How the year compares with the one before, as short notes for the
// numbers. The current year is compared with the same date last year, so a
// half-finished year isn't set against a whole one. Null when last year has
// no books.
export function comparedWithLastYear(data, story, today) {
  if (story.state === "future" || !story.count) return null;
  const last = String(Number(story.year) - 1);
  let before = data.books.filter((b) => yearOf(b) === last);
  const soFar = story.state === "current";
  if (soFar) before = before.filter((b) => b.finished.slice(5) <= today.slice(5));
  const whole = data.books.filter((b) => yearOf(b) === last);
  // A year with only a handful of books logged is too small to compare with.
  if (!before.length || whole.length < 5) return null;
  const now = yearNumbers(story.books);
  const then = yearNumbers(before);
  const thenWhole = yearNumbers(whole);
  const when = soFar ? `by this date in ${last}` : `in ${last}`;

  const more = (diff, unit) =>
    diff === 0 ? `Same as ${when}` : `${plural(Math.abs(diff), unit)} ${diff > 0 ? "more" : "fewer"} than ${when}`;
  const share = (a, b) => {
    if (!b) return null;
    const pct = Math.round(((a - b) / b) * 100);
    return pct === 0 ? `About the same as ${when}` : `${Math.abs(pct)}% ${pct > 0 ? "more" : "fewer"} than ${when}`;
  };
  const moved = (a, b, digits) => {
    if (a == null || b == null) return null;
    const x = a.toFixed(digits);
    const y = b.toFixed(digits);
    return x === y ? `Same as ${last}` : `${Number(x) > Number(y) ? "Up" : "Down"} from ${y} in ${last}`;
  };
  return {
    books: more(story.count - before.length, "book"),
    pages: share(now.pages, then.pages),
    rating: moved(now.averageRating, thenWhole.averageRating, 2),
    days: moved(now.averageDays, thenWhole.averageDays, 1),
  };
}

// One row per book read during the year: where its bar starts and ends, as
// fractions of the year (clipped to the year), oldest start first. Books
// still being read run to today; a book with no start date is a single day.
export function timelineRows(data, year, today) {
  const start = parseDay(`${year}-01-01`);
  const end = parseDay(`${Number(year) + 1}-01-01`);
  const span = end - start;
  const at = (iso) => Math.min(1, Math.max(0, (parseDay(iso) - start) / span));
  const rows = [];
  for (const book of data.books) {
    const to = book.status === "reading" ? today : book.finished;
    if (!to) continue;
    const from = book.started || to;
    if (from.slice(0, 4) > year || to.slice(0, 4) < year) continue;
    if (book.status === "read" && yearOf(book) !== year) continue;
    rows.push({
      book,
      from: at(from),
      to: Math.max(at(from) + 1 / 365, Math.min(1, (parseDay(to) - start + 86400000) / span)),
      clipped: from < `${year}-01-01`,
      open: book.status === "reading",
      startIso: from,
    });
  }
  rows.sort((a, b) => a.startIso.localeCompare(b.startIso) || a.to - b.to);
  return rows;
}
