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

// A book read more than once is several entries in data.books, one per read,
// so the shelf and the timeline show each read in its own place. All books
// and the book pop-up show the book once, with its reads listed.
export const bookKey = (book) => `${book.title}\n${book.author}`.toLowerCase();

// Each book's reads, oldest first (data.books is in the order read).
export function readsByBook(books) {
  const all = new Map();
  for (const b of books) {
    const key = bookKey(b);
    if (!all.has(key)) all.set(key, []);
    all.get(key).push(b);
  }
  return all;
}

// A list with each book in it once: its last entry, where its first one was.
export const oncePerBook = (books) => [...new Map(books.map((b) => [bookKey(b), b])).values()];

// The rating from the latest read that has one.
export const latestRating = (reads) => reads.findLast((r) => r.rating != null)?.rating ?? null;

export const timesRead = (n) => (n === 2 ? "Read twice" : `Read ${n} times`);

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

// Jewel-toned bookcloth. A series with two or more books here is bound as a
// matching set: one colour, and its number at the foot of each spine. Other
// books take their author's colour, each title shifting the shade a little.
// Colours go out in reading order, each new set or author taking the colour
// used least that none of the last few did, so books side by side on a
// shelf differ.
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
  [300, 26, 29], // plum
  [204, 22, 33], // slate
];

function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const seriesName = (b) => (typeof b.series?.name === "string" && b.series.name ? b.series.name : "");

export function assignCloth(books) {
  const inSeries = new Map();
  for (const b of books) {
    const name = seriesName(b);
    if (!name) continue;
    if (!inSeries.has(name)) inSeries.set(name, new Set());
    inSeries.get(name).add(b.title); // a reread isn't a second book
  }
  const groupOf = (b) => {
    const name = seriesName(b);
    return name && inSeries.get(name).size > 1 ? `series:${name}` : `author:${b.author}`;
  };
  const when = (b) => b.finished || b.started || "9999";
  const inOrder = [...books].sort((a, b) => when(a).localeCompare(when(b)) || a.title.localeCompare(b.title));
  const byGroup = new Map();
  const uses = CLOTH.map(() => 0);
  const recent = [];
  for (const b of inOrder) {
    const group = groupOf(b);
    if (!byGroup.has(group)) {
      let pick = -1;
      CLOTH.forEach((_, i) => {
        if (recent.includes(i)) return;
        if (pick < 0 || uses[i] < uses[pick]) pick = i;
      });
      byGroup.set(group, pick);
      uses[pick] += 1;
    }
    const i = byGroup.get(group);
    if (recent[recent.length - 1] !== i) {
      recent.push(i);
      if (recent.length > 5) recent.shift();
    }
  }
  for (const b of books) {
    const group = groupOf(b);
    const set = group.startsWith("series:");
    const [hue, sat, light] = CLOTH[byGroup.get(group)];
    const k = hash(b.title);
    const l = set ? light : light + ((k % 9) - 4) * 1.1;
    const hh = set ? hue : hue + (((k >> 4) % 7) - 3) * 2;
    b.volume = set && Number.isInteger(b.series.n) && b.series.n > 0 ? b.series.n : null;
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

// ------------------------------------------------------------ year wrap-up

// The wrap-up button is only on the page on the last day of the year, by the
// reader's own clock.
export const isWrapDay = (today) => today.slice(5) === "12-31";

// Everything the year's wrap-up says, or null when nothing was finished.
// Counts are of reads, as on the shelf, so a reread counts again; the lists
// of books and covers have each book once.
export function wrapUp(data, year, today) {
  const story = yearStory(data, year, today);
  if (!story.count) return null;
  const numbers = yearNumbers(story.books);
  const all = readsByBook(data.books);
  const books = oncePerBook(story.books);
  const most = Math.max(...numbers.months.map((m) => m.length));
  const author = numbers.topAuthor;
  // On the last day the year counts as done, so it is set against the whole of
  // the one before and spoken of in the past.
  const over = story.state === "past" || isWrapDay(today);
  const versus = comparedWithLastYear(data, story, today)?.books;
  return {
    over,
    year,
    count: story.count,
    reads: story.books,
    books,
    rereads: story.books.filter((b) => b.reread || all.get(bookKey(b)).indexOf(b) > 0).length,
    goal: story.goal,
    reachedOn: story.reachedOn || null,
    versus: (over ? versus?.replace(" by this date in ", " in ") : versus) || null,
    ...numbers,
    topAuthor: author ? { ...author, books: books.filter((b) => b.author === author.name) } : null,
    fiveStars: oncePerBook(story.books.filter((b) => b.rating === 5)),
    busiest: { month: numbers.months.findIndex((m) => m.length === most), count: most },
  };
}
