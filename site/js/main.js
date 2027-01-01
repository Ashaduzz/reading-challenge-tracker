import { $, append, clear, h, svg } from "./dom.js";
import {
  assignCloth,
  bookKey,
  comparedWithLastYear,
  daysBetween,
  defaultYear,
  formatDay,
  latestRating,
  monthName,
  number,
  oncePerBook,
  plural,
  ratingText,
  readsByBook,
  timelineRows,
  timesRead,
  todayIso,
  yearNumbers,
  yearOf,
  yearStory,
  yearsOf,
  wrapIsOut,
} from "./books.js";
import { fitSpines, fontsReady, packTimeline } from "./fit.js";
import { setupWrap } from "./wrap.js";

const motion = window.matchMedia("(prefers-reduced-motion: no-preference)");
const moving = () => motion.matches;
const today = todayIso();

let data = null;
let byId = new Map();
let bookReads = new Map();
let currentYear = null;

// Every year is painted its own colour, taken in turn from the six in
// styles.css. It colours the header, the wall behind the shelf and the footer.
const PAINTS = 6;
function paint(year) {
  const root = document.documentElement;
  root.dataset.paint = String(Number(year) % PAINTS);
  $('meta[name="theme-color"]')?.setAttribute("content", getComputedStyle(root).getPropertyValue("--wall").trim());
}
paint(today.slice(0, 4));

// ------------------------------------------------------------ small pieces

let starId = 0;
function stars(rating, { size = "md" } = {}) {
  const label = rating == null ? "Not rated" : `Rated ${ratingText(rating)} out of 5`;
  const shape = (i) =>
    svg("path", {
      d: "M12 2.2l2.95 6.3 6.85.8-5.07 4.7 1.36 6.8L12 17.4l-6.09 3.4 1.36-6.8L2.2 9.3l6.85-.8z",
      transform: `translate(${i * 24} 0)`,
    });
  const id = `star-clip-${(starId += 1)}`;
  const width = rating == null ? 0 : (rating / 5) * 120;
  return svg(
    "svg",
    { class: `stars stars-${size}`, viewBox: "0 0 120 24", role: "img", "aria-label": label },
    svg("defs", null, svg("clipPath", { id }, svg("rect", { x: 0, y: 0, width, height: 24 }))),
    svg("g", { class: "stars-empty" }, [0, 1, 2, 3, 4].map(shape)),
    svg("g", { class: "stars-full", "clip-path": `url(#${id})` }, [0, 1, 2, 3, 4].map(shape))
  );
}

function coverArt(book, { alt = "", eager = false } = {}) {
  if (book.cover) {
    return h("img", {
      class: "cover-img",
      src: book.cover,
      alt,
      loading: eager ? "eager" : "lazy",
      decoding: "async",
      width: 400,
      height: Math.round(400 / (book.coverRatio || 0.66)),
    });
  }
  // No cover on file: a plain clothbound front with the title stamped on.
  return h(
    "div",
    { class: "cover-plain", style: { "--cloth": book.cloth }, role: alt ? "img" : null, "aria-label": alt || null },
    h("span", { class: "cover-plain-title", text: book.title }),
    h("span", { class: "cover-plain-author", text: book.author })
  );
}

// A book's front cover, flat, at its own shape.
function cover(book, { eager = false, cls = "" } = {}) {
  return h(
    "span",
    { class: ["cover", cls], style: { "--cloth": book.cloth, "--ratio": book.coverRatio || 0.66 } },
    coverArt(book, { eager })
  );
}

// The same cover standing on the floor of a fixed 2:3 space, so a row of
// books lines up along the bottom and no cover is ever cropped.
function standing(book, opts) {
  return h("span", { class: "stand" }, cover(book, opts));
}

function countUp(el, to, duration, decimals = 0) {
  const show = (v) => (decimals ? v.toFixed(decimals) : number(Math.round(v)));
  if (!moving() || to === 0) {
    el.textContent = show(to);
    return;
  }
  const start = performance.now();
  const step = (t) => {
    const p = Math.min(1, (t - start) / duration);
    const eased = 1 - (1 - p) ** 3;
    el.textContent = show(to * eased);
    if (p < 1) requestAnimationFrame(step);
  };
  el.textContent = show(0);
  requestAnimationFrame(step);
}

// ------------------------------------------------------- scroll reveals
//
// Things slide up into place the first time they scroll into view. The CSS
// only hides an element that has data-reveal while <html> has .motion, which
// is set only when reduced motion isn't asked for, so nothing is ever left
// hidden without JavaScript. Elements that arrive together are staggered.

let revealer = null;

function onReveal(entries) {
  let n = 0;
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    const el = entry.target;
    revealer.unobserve(el);
    el.style.setProperty("--delay", `${Math.min(n, 8) * 70}ms`);
    n += 1;
    el.classList.add("is-in");
    for (const num of el.querySelectorAll("[data-count-to]")) {
      countUp(num, Number(num.dataset.countTo), 1100, Number(num.dataset.decimals || 0));
    }
  }
}

function reveal(el) {
  if (!moving() || typeof IntersectionObserver !== "function") return el;
  revealer ??= new IntersectionObserver(onReveal, { rootMargin: "0px 0px -6% 0px", threshold: 0.08 });
  el.classList.remove("is-in");
  el.dataset.reveal = "";
  revealer.observe(el);
  return el;
}

function seriesText(book) {
  const name = typeof book.series?.name === "string" ? book.series.name : "";
  if (!name) return "";
  return Number.isInteger(book.series.n) ? `${name}, book ${book.series.n}` : name;
}

// Every read of a book, for the places that show it once.
const readsOf = (book) => bookReads.get(bookKey(book)) || [book];

function bookLabel(book, { rating = book.rating, times = 1 } = {}) {
  const bits = [`${book.title} by ${book.author}`];
  if (seriesText(book)) bits.push(seriesText(book));
  if (book.status === "reading") bits.push("reading now");
  if (times > 1) bits.push(timesRead(times).toLowerCase());
  else if (book.reread) bits.push("reread");
  if (rating != null) bits.push(`rated ${ratingText(rating)} of 5`);
  if (book.finished) bits.push(`finished ${formatDay(book.finished)}`);
  return bits.join(", ");
}

// ------------------------------------------------------------------- shelf

// One year switch for the whole section: the shelf and its numbers.
function renderYearTabs(years) {
  const nav = clear($("#year-tabs"));
  for (const y of years) {
    nav.append(
      h("a", {
        class: "year-tab",
        href: `#/year/${y}`,
        "aria-current": y === currentYear ? "true" : null,
        text: y,
      })
    );
  }
}

function headline(story) {
  const count = h("span", { class: "count" }, "0");
  const lines = [];
  const noun = story.count === 1 ? "book" : "books";
  if (story.state === "future" || (story.state === "current" && story.count === 0)) {
    lines.push(h("h1", { class: "year-line" }, `${story.year} is a blank page so far.`));
  } else if (story.state === "current") {
    lines.push(h("h1", { class: "year-line" }, `In ${story.year} I’ve finished `, count, ` ${noun} so far.`));
  } else {
    lines.push(h("h1", { class: "year-line" }, `In ${story.year} I finished `, count, ` ${noun}.`));
  }

  let goalText = "";
  if (story.goal) {
    if (story.reachedOn) {
      goalText = `The goal was ${story.goal}. I reached it on ${formatDay(story.reachedOn, { year: false, long: true })}.`;
      if (story.state === "current") goalText = `My goal is ${story.goal}, and I reached it on ${formatDay(story.reachedOn, { year: false, long: true })}.`;
    } else if (story.state === "current") {
      const left = story.goal - story.count;
      const pace =
        story.ahead > 0
          ? `I’m ${plural(story.ahead, "book")} ahead of pace.`
          : story.ahead < 0
            ? `I’m ${plural(-story.ahead, "book")} behind pace.`
            : "I’m right on pace.";
      goalText = `My goal is ${story.goal}, ${plural(left, "book")} to go. ${pace}`;
    } else if (story.state === "future") {
      goalText = `The goal is ${plural(story.goal, "book")}.`;
    } else {
      goalText = `The goal was ${story.goal}. I got ${Math.round((story.count / story.goal) * 100)}% of the way.`;
    }
  }
  // The count is already in the headline, so how it compares with last year
  // follows it in words, not in a figure of its own. It goes before the goal,
  // so "that" can only mean the count.
  const versus = comparedWithLastYear(data, story, today)?.books;
  if (versus) goalText = `That’s ${versus.replace(/^Same/, "the same")}. ${goalText}`.trim();
  if (goalText) lines.push(h("p", { class: "year-goal", text: goalText }));
  return { lines, count };
}

// The foot of a spine: the book's number in its series, as on a boxed set,
// or else the author's initial.
function spineFoot(book) {
  if (book.volume) return h("span", { class: "spine-foot is-number", "aria-hidden": "true", text: String(book.volume) });
  const surname = book.author.trim().split(/\s+/).pop() || "";
  return h("span", { class: "spine-foot", "aria-hidden": "true", text: surname.charAt(0) });
}

let shelfObserver = null;

function renderShelf(story, { animate }) {
  const head = clear($("#year-head"));
  const { lines, count } = headline(story);
  append(head, lines);

  paint(story.year);
  const shelf = clear($("#bookcase"));
  shelf.classList.remove("is-waiting", "is-arriving");
  story.books.forEach((book, i) => {
    const spine = h(
      "button",
      {
        type: "button",
        class: ["spine", book.reread && "is-reread"],
        "aria-label": bookLabel(book),
        style: {
          "--w": `${book.spineWidth}px`,
          "--hf": book.spineHeight,
          "--cloth": book.cloth,
          "--cloth-dark": book.clothDark,
          "--i": i,
        },
        on: {
          click: (e) => openBook(book, { list: story.books, from: e.currentTarget }),
          pointerenter: () => pullOut(book, story),
          focus: () => pullOut(book, story),
        },
      },
      h("span", { class: "spine-band", "aria-hidden": "true" }),
      h("span", { class: "spine-title", text: book.title }),
      spineFoot(book),
      h("span", { class: "spine-band spine-band-foot", "aria-hidden": "true" })
    );
    shelf.append(h("li", { class: "slot" }, spine));
    if (story.goal && i + 1 === story.goal && story.books.length > story.goal) shelf.append(goalMark(story, i + 1));
  });

  const missing = story.goal ? Math.min(400, story.goal - story.count) : 0;
  for (let i = 0; i < missing; i += 1) {
    const k = (i * 7919) % 23;
    shelf.append(
      h(
        "li",
        { class: "slot slot-empty", "aria-hidden": "true", style: { "--w": `${20 + (k % 9)}px`, "--hf": 0.8 + k / 110, "--i": story.count + i } },
        h("span", { class: "ghost" })
      )
    );
  }
  if (story.goal && story.books.length <= story.goal) shelf.append(goalMark(story, story.goal));
  shelf.setAttribute("aria-label", `Books finished in ${story.year}`);

  // The books go up on the shelf once it is on screen.
  shelfObserver?.disconnect();
  if (animate && moving()) {
    shelf.classList.add("is-waiting");
    shelfObserver = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        shelf.classList.replace("is-waiting", "is-arriving");
        shelfObserver.disconnect();
      },
      { threshold: 0.05 }
    );
    shelfObserver.observe(shelf);
  }

  fitSpines(shelf);
  countUp(count, story.count, Math.min(1600, 300 + story.count * 22));
  pullOut(story.books[story.books.length - 1], story);
}

function goalMark(story, n) {
  return h(
    "li",
    { class: "slot slot-goal", style: { "--i": n } },
    h("span", { class: "goal-mark", text: `Goal ${n}` })
  );
}

// The book beside the headline: the last one finished, until you point at (or
// tab to) another on the shelf.
function pullOut(book, story) {
  const el = $("#pulled");
  el.hidden = !book;
  if (!book) return;
  const last = book === story.books[story.books.length - 1];
  append(
    clear(el),
    h(
      "button",
      {
        type: "button",
        class: "pulled-cover",
        "aria-label": `Open ${book.title}`,
        on: { click: (e) => openBook(book, { list: story.books, from: e.currentTarget.querySelector(".cover") }) },
      },
      standing(book, { eager: true })
    ),
    h(
      "div",
      { class: "pulled-text" },
      h("p", { class: "pulled-when", text: `${last ? "Last finished, " : "Finished "}${formatDay(book.finished, { year: false })}` }),
      h("cite", { class: ["pulled-title", book.title.length > 34 && "is-long"], text: book.title }),
      h("p", { class: "pulled-author", text: book.author }),
      h("p", { class: "pulled-meta" }, book.rating != null ? stars(book.rating, { size: "sm" }) : null, book.reread ? h("span", { class: "tag", text: "Reread" }) : null)
    )
  );
}

// ---------------------------------------------------------- owner choices
//
// site-settings.json (written by the owner editor) can retitle the site, add
// a tagline and an "about me", pick a colour theme and reorder or hide
// sections. The build bakes the title and theme into the HTML; this repeats
// them so a stale cached page still matches its data.

const SECTION_IDS = ["shelf", "now", "next", "favourites", "reviews", "library"];
const sectionWanted = new Map(SECTION_IDS.map((id) => [id, true]));

function applySite(site) {
  if (!site || typeof site !== "object") return;
  if (typeof site.theme === "string" && /^[a-z]{1,20}$/.test(site.theme)) document.documentElement.dataset.theme = site.theme;
  if (typeof site.title === "string" && site.title) {
    document.title = site.title;
    $(".wordmark").textContent = site.title;
  }
  if (typeof site.tagline === "string" && site.tagline) {
    const tagline = $("#tagline");
    tagline.textContent = site.tagline;
    tagline.hidden = false;
  }
  const about = Array.isArray(site.about) ? site.about.filter((p) => typeof p === "string" && p) : [];
  if (about.length) {
    append(clear($("#about-text")), about.map((p) => h("p", { text: p })));
    $("#about").hidden = false;
  }
  if (Array.isArray(site.sections)) {
    const main = $("main");
    const nav = $("#site-nav");
    for (const section of site.sections) {
      if (!SECTION_IDS.includes(section?.id)) continue;
      main.append(document.getElementById(section.id));
      const link = nav.querySelector(`a[href="#${section.id}"]`);
      if (link) nav.append(link);
      sectionWanted.set(section.id, section.show !== false);
    }
  }
}

// A section shows when the owner wants it and it has something to show.
function showSection(id, hasContent = true) {
  const on = sectionWanted.get(id) && hasContent;
  document.getElementById(id).hidden = !on;
  const link = $(`#site-nav a[href="#${id}"]`);
  if (link) link.hidden = !on;
}

// ------------------------------------------------------------- favourites

function renderFavourites() {
  const favourites = data.books
    .filter((b) => Number.isInteger(b.favourite))
    .sort((a, b) => a.favourite - b.favourite);
  showSection("favourites", favourites.length > 0);
  const list = clear($("#favourite-list"));
  for (const book of favourites) {
    const rating = latestRating(readsOf(book));
    list.append(
      reveal(h(
        "li",
        { class: "favourite" },
        h(
          "button",
          {
            type: "button",
            class: "favourite-book",
            "aria-label": bookLabel(book, { rating, times: readsOf(book).length }),
            on: { click: (e) => openBook(book, { list: favourites, from: e.currentTarget.querySelector(".cover") }) },
          },
          standing(book)
        ),
        h("cite", { class: "favourite-title", text: book.title }),
        h("span", { class: "favourite-author", text: book.author }),
        rating != null ? stars(rating, { size: "sm" }) : null
      ))
    );
  }
}

// ----------------------------------------------------------- reading now

function renderNow() {
  const reading = data.books
    .filter((b) => b.status === "reading")
    .sort((a, b) => (b.started || "").localeCompare(a.started || ""));
  const list = clear($("#now-list"));
  showSection("now", reading.length > 0);
  for (const book of reading) {
    const day = book.started ? daysBetween(book.started, today) + 1 : null;
    const button = h(
      "button",
      { type: "button", class: "now-book", "aria-label": `${book.title} by ${book.author}, reading now`, on: { click: (e) => openBook(book, { list: reading, from: e.currentTarget.querySelector(".cover") }) } },
      standing(book)
    );
    list.append(
      reveal(h(
        "li",
        { class: "now-item" },
        button,
        h(
          "div",
          { class: "now-text" },
          h("cite", { class: "now-title", text: book.title }),
          h("span", { class: "now-author", text: book.author }),
          day != null && day > 0
            ? h("span", { class: "now-day", text: `Day ${number(day)}, started ${formatDay(book.started, { year: false })}` })
            : null
        )
      ))
    );
  }
}

// ---------------------------------------------------------------- up next

// Books I want to read next, from BookOrbit.
function renderUpNext() {
  const upNext = data.upNext;
  showSection("next", upNext.length > 0);
  const list = clear($("#next-list"));
  for (const book of upNext) {
    list.append(
      reveal(
        h(
          "li",
          { class: "next" },
          h(
            "button",
            {
              type: "button",
              class: "card-button",
              "aria-label": `${book.title} by ${book.author}, up next`,
              on: { click: (e) => openBook(book, { list: upNext, from: e.currentTarget.querySelector(".cover") }) },
            },
            standing(book),
            h("span", { class: "card-title", text: book.title }),
            h("span", { class: "card-author", text: book.author })
          )
        )
      )
    );
  }
}

// ---------------------------------------------------------------- numbers

let numbersObserver = null;

// The rest of the year's section: figures on the wall under the shelf, then
// the charts. A year with nothing finished is just its shelf.
function renderNumbers(story) {
  const figures = clear($("#figures"));
  const body = clear($("#numbers"));
  packed = null;
  body.classList.remove("is-waiting", "is-dropping");
  figures.hidden = body.hidden = !story.count;
  if (!story.count) return;
  const n = yearNumbers(story.books);

  const tallest = Math.max(...n.months.map((m) => m.length));
  const months = h("ol", { class: "months", style: { "--tallest": tallest } });
  n.months.forEach((books, m) => {
    const stack = h("ol", { class: "stack", "aria-label": `${monthName(m, true)}: ${plural(books.length, "book")}` });
    books.forEach((book, i) => {
      stack.append(
        h(
          "li",
          null,
          h("button", {
            type: "button",
            class: "brick",
            "aria-label": bookLabel(book),
            title: book.title,
            style: {
              "--len": `${Math.round(58 + Math.min(42, ((book.pages || 320) / 1200) * 42))}%`,
              "--cloth": book.cloth,
              "--cloth-dark": book.clothDark,
              "--i": i,
              "--m": m,
            },
            on: { click: (e) => openBook(book, { list: story.books, from: e.currentTarget }) },
          })
        )
      );
    });
    months.append(
      h(
        "li",
        { class: "month" },
        h("span", { class: "month-count", "aria-hidden": "true", text: books.length || "" }),
        stack,
        h("span", { class: "month-name", "aria-hidden": "true", text: monthName(m) })
      )
    );
  });

  // The headline figures, which count up as they scroll into view.
  const vs = comparedWithLastYear(data, story, today) || {};
  const stat = (label, value, note, decimals = 0) =>
    figures.append(
      reveal(
        h(
          "div",
          { class: "stat" },
          h("dt", { text: label }),
          h("dd", {
            class: "stat-value",
            text: decimals ? value.toFixed(decimals) : number(value),
            dataset: moving() ? { countTo: value, decimals } : null,
          }),
          note ? h("dd", { class: "stat-note", text: note }) : null
        )
      )
    );
  stat("Pages read", n.pages, vs.pages);
  if (n.averageRating != null) stat("Average rating", n.averageRating, vs.rating, 2);
  if (n.averageDays != null) stat("Days per book", n.averageDays, vs.days, 1);

  const ledger = h("dl", { class: "ledger" });
  const entry = (label, value, note) =>
    ledger.append(h("div", { class: "ledger-row" }, h("dt", { text: label }), h("dd", null, h("span", { class: "ledger-value", text: value }), note ? h("span", { class: "ledger-note", text: note }) : null)));
  if (n.longest) entry("Longest book", `${number(n.longest.pages)} pages`, n.longest.title);
  if (n.quickest) entry("Quickest read", plural(n.quickest.days, "day"), n.quickest.book.title);
  if (n.topAuthor) entry("Most read author", n.topAuthor.name, plural(n.topAuthor.count, "book"));

  const most = n.genres[0][1];
  const genres = h("ul", { class: "bars", "aria-label": "Books by genre" });
  n.genres.forEach(([name, count], i) => {
    genres.append(
      h(
        "li",
        { class: "bar" },
        h("span", { class: "bar-name", text: name }),
        h("span", { class: "bar-track", "aria-hidden": "true" }, h("span", { class: "bar-fill", style: { "--share": count / most, "--n": i } })),
        h("span", { class: "bar-count", text: count })
      )
    );
  });

  append(
    body,
    h(
      "div",
      { class: "numbers-grid" },
      reveal(h("figure", { class: "months-figure" }, h("h2", { class: "side-title", text: "Books by month" }), months, h("figcaption", { text: "Each block is a book, in the month I finished it. Longer books are wider." }))),
      h(
        "div",
        { class: "numbers-side" },
        ledger.childElementCount ? reveal(ledger) : null,
        reveal(h("div", null, h("h2", { class: "side-title", text: "By genre" }), genres))
      )
    ),
    timeline(story)
  );
  if (packed) packTimeline(packed.list, packed.rows);

  numbersObserver?.disconnect();
  if (moving()) {
    body.classList.add("is-waiting");
    numbersObserver = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          body.classList.replace("is-waiting", "is-dropping");
          numbersObserver.disconnect();
        }
      },
      { threshold: 0.25 }
    );
    numbersObserver.observe(months);
  }
}

// The year as bars: each book from the day I started it to the day I
// finished it, with its title beside it. Bars share a line wherever they and
// their titles don't touch (packTimeline works out which), so the whole year
// fits any screen with every title readable.
function timeline(story) {
  const rows = timelineRows(data, story.year, today);
  if (!rows.length) return null;
  const span = (r) =>
    r.book.started
      ? `${formatDay(r.book.started, { year: r.clipped })} to ${r.open ? "now" : formatDay(r.book.finished, { year: false })}`
      : `finished ${formatDay(r.book.finished, { year: false })}`;
  const inYear = daysBetween(`${story.year}-01-01`, `${Number(story.year) + 1}-01-01`);
  const at = (iso) => daysBetween(`${story.year}-01-01`, iso) / inYear;

  const list = h("ol", { class: "timeline", "aria-label": `Books read in ${story.year}, from start to finish` });
  for (const r of rows) {
    const title = r.book.firstRead ? `${r.book.title} (reread)` : r.book.title;
    list.append(
      h(
        "li",
        { class: "tl-item" },
        h(
          "button",
          {
            type: "button",
            class: "tl-book",
            "aria-label": `${title}, ${span(r)}`,
            title: `${title}: ${span(r)}`,
            style: { "--cloth": r.book.cloth },
            on: { click: (e) => openBook(r.book, { list: rows.map((x) => x.book), from: e.currentTarget.querySelector(".tl-bar") }) },
          },
          h("span", { class: ["tl-bar", r.clipped && "is-clipped", r.open && "is-open"] }),
          h("span", { class: "tl-title", text: title })
        )
      )
    );
  }
  const months = Array.from({ length: 12 }, (_, m) =>
    h("span", { class: "tl-month", style: { "--at": at(`${story.year}-${String(m + 1).padStart(2, "0")}-01`) } }, h("span", { class: "m-long", text: monthName(m) }), h("span", { class: "m-short", text: monthName(m)[0] }))
  );
  const todayMark = story.state === "current" ? h("span", { class: "tl-today", "aria-hidden": "true", style: { "--at": at(today) + 0.5 / inYear } }) : null;
  const frame = h("div", { class: "tl-frame" }, h("div", { class: "tl-months", "aria-hidden": "true" }, months), todayMark, list);
  packed = { list, rows };
  return h(
    "figure",
    { class: "timeline-figure" },
    h("h2", { class: "side-title", text: "When I read them" }),
    reveal(frame),
    h("figcaption", { text: "Each bar runs from the day I started a book to the day I finished it. Select one to open the book." })
  );
}

// The timeline on the page and its rows, to pack again when the width changes.
let packed = null;

// ---------------------------------------------------------------- reviews

function renderReviews() {
  const reviewed = oncePerBook(data.books)
    .filter((b) => b.review)
    .sort((a, b) => (b.finished || b.started || "").localeCompare(a.finished || a.started || ""));
  showSection("reviews", reviewed.length > 0);
  const list = clear($("#review-list"));
  for (const book of reviewed) {
    const rating = latestRating(readsOf(book));
    list.append(
      reveal(h(
        "li",
        { class: "review" },
        h("button", { type: "button", class: "review-cover", "aria-label": `Open ${book.title}`, on: { click: (e) => openBook(book, { list: reviewed, from: e.currentTarget.querySelector(".cover") }) } }, cover(book)),
        h(
          "article",
          { class: "review-body" },
          h("h3", { class: "review-title" }, h("cite", { text: book.title })),
          h("p", { class: "review-meta" }, h("span", { text: book.author }), rating != null ? stars(rating, { size: "sm" }) : null),
          h("blockquote", { class: "review-text" }, book.review.map((p) => h("p", { text: p })))
        )
      ))
    );
  }
}

// ---------------------------------------------------------------- library

const libraryState = { q: "", genre: "", year: "", sort: "recent" };

// The list opens with the first few rows, and a button shows the rest.
const FIRST_BOOKS = 24;
let showAll = false;

function setupLibrary() {
  const genres = [...new Set(data.books.flatMap((b) => b.genres || []))].sort();
  const years = [...new Set(data.books.map(yearOf).filter(Boolean))].sort().reverse();
  const genreSel = $("#lib-genre");
  for (const g of genres) genreSel.append(h("option", { value: g, text: g }));
  const yearSel = $("#lib-year");
  for (const y of years) yearSel.append(h("option", { value: y, text: y }));
  yearSel.append(h("option", { value: "reading", text: "Reading now" }));

  let timer = 0;
  $("#lib-q").addEventListener("input", (e) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      libraryState.q = e.target.value.slice(0, 100);
      renderLibrary();
    }, 120);
  });
  for (const [id, key] of [["#lib-genre", "genre"], ["#lib-year", "year"], ["#lib-sort", "sort"]]) {
    $(id).addEventListener("change", (e) => {
      libraryState[key] = e.target.value;
      renderLibrary();
    });
  }
  $("#library-form").addEventListener("submit", (e) => e.preventDefault());
  $("#library-more").addEventListener("click", () => {
    showAll = true;
    renderLibrary();
    $("#library-grid").children[FIRST_BOOKS]?.querySelector("button")?.focus({ preventScroll: true });
  });
}

// One card for each book. With a year picked, the card is that year's read.
function libraryBooks() {
  const q = libraryState.q.trim().toLowerCase();
  let list = oncePerBook(
    data.books.filter((b) => {
      if (q && !`${b.title} ${b.author}`.toLowerCase().includes(q)) return false;
      if (libraryState.genre && !(b.genres || []).includes(libraryState.genre)) return false;
      if (libraryState.year === "reading") return b.status === "reading";
      if (libraryState.year && yearOf(b) !== libraryState.year) return false;
      return true;
    })
  );
  const by = {
    recent: (a, b) => (b.finished || "9999").localeCompare(a.finished || "9999"),
    rating: (a, b) => (b.rating ?? -1) - (a.rating ?? -1) || (b.finished || "").localeCompare(a.finished || ""),
    title: (a, b) => a.title.replace(/^(the|a|an) /i, "").localeCompare(b.title.replace(/^(the|a|an) /i, "")),
    author: (a, b) => a.author.split(" ").pop().localeCompare(b.author.split(" ").pop()) || (a.finished || "").localeCompare(b.finished || ""),
    longest: (a, b) => (b.pages || 0) - (a.pages || 0),
  }[libraryState.sort];
  list = [...list].sort(by);
  return list;
}

function renderLibrary() {
  const list = libraryBooks();
  const grid = clear($("#library-grid"));
  const first = data.books.map(yearOf).filter(Boolean).sort()[0];
  $("#library-count").textContent =
    list.length === bookReads.size
      ? `${plural(list.length, "book")}${first ? ` since ${first}` : ""}`
      : `${plural(list.length, "book")} match`;
  const shown = showAll ? list : list.slice(0, FIRST_BOOKS);
  const more = $("#library-more");
  more.hidden = shown.length === list.length;
  more.textContent = `Show all ${number(list.length)} books`;
  if (!list.length) {
    grid.append(
      h(
        "li",
        { class: "empty" },
        h("p", { text: "No books match those filters." }),
        h("button", { type: "button", class: "text-button", on: { click: resetLibrary }, text: "Clear filters" })
      )
    );
    return;
  }
  for (const book of shown) {
    const times = readsOf(book).length;
    const rating = book.rating ?? latestRating(readsOf(book));
    grid.append(
      reveal(h(
        "li",
        { class: "card" },
        h(
          "button",
          { type: "button", class: "card-button", "aria-label": bookLabel(book, { rating, times }), on: { click: (e) => openBook(book, { list, from: e.currentTarget.querySelector(".card-cover") }) } },
          standing(book, { cls: "card-cover" }),
          h("span", { class: "card-title", text: book.title }),
          h("span", { class: "card-author", text: book.author }),
          h(
            "span",
            { class: "card-meta" },
            book.status === "reading"
              ? h("span", { class: "tag", text: "Reading now" })
              : [
                  rating != null ? stars(rating, { size: "sm" }) : null,
                  h("span", { class: "card-date", text: formatDay(book.finished) }),
                  times > 1 || book.reread ? h("span", { class: "tag", text: times > 1 ? timesRead(times) : "Reread" }) : null,
                ]
          )
        )
      ))
    );
  }
}

function resetLibrary() {
  Object.assign(libraryState, { q: "", genre: "", year: "", sort: "recent" });
  $("#library-form").reset();
  renderLibrary();
  $("#lib-q").focus();
}

// ----------------------------------------------------------------- dialog

const dialog = () => $("#book-dialog");
let dialogList = [];
let dialogBook = null;
let pushedHash = false;

const paragraphs = (value) => (Array.isArray(value) ? value.filter((p) => typeof p === "string" && p) : []);

function dialogPart(title, cls, text) {
  return text.length ? h("section", { class: ["dialog-part", cls] }, h("h3", { class: "dialog-part-title", text: title }), text.map((p) => h("p", { text: p }))) : null;
}

// "Oct 25 to Nov 15, 2026", or as much of that as is known.
function readDates(read) {
  if (!read.finished) return read.started ? `Since ${formatDay(read.started)}` : "Reading now";
  if (!read.started) return `Finished ${formatDay(read.finished)}`;
  if (read.started === read.finished) return formatDay(read.finished);
  const sameYear = read.started.slice(0, 4) === read.finished.slice(0, 4);
  return `${formatDay(read.started, { year: !sameYear })} to ${formatDay(read.finished)}`;
}

function readPace(read) {
  if (!read.started) return "";
  const days = daysBetween(read.started, read.finished || today) + 1;
  if (!read.finished) return `${plural(days, "day")} so far`;
  return [plural(days, "day"), read.pages && `${number(Math.round(read.pages / days))} pages a day`].filter(Boolean).join(", ");
}

// One row for each read, the same for a book read once or many times.
function readList(reads) {
  return h(
    "section",
    { class: "dialog-part" },
    h("h3", { class: "dialog-part-title", text: "When I read it" }),
    h(
      "ol",
      { class: "reads" },
      reads.map((read, i) =>
        h(
          "li",
          null,
          h("span", { class: "read-name", text: i || read.reread ? "Reread" : "First read" }),
          read.status === "reading"
            ? null // the tag under the title already says so
            : read.rating != null
              ? stars(read.rating, { size: "md" })
              : h("span", { class: "muted", text: "Not rated" }),
          h("span", { class: "read-dates", text: readDates(read) }),
          readPace(read) ? h("span", { class: "read-pace", text: readPace(read) }) : null
        )
      )
    )
  );
}

function fillDialog(book) {
  dialogBook = book;
  const body = clear($("#dialog-body"));
  body.scrollTop = 0;
  dialog().style.setProperty("--cloth", book.cloth);

  // Whichever read was picked, the pop-up is about the book: the rating is the
  // latest one, and each read has its own row. An Up next book has no reads.
  const reads = readsOf(book);
  const latest = reads[reads.length - 1];
  const again = reads.length > 1;
  const rating = latestRating(reads);

  const facts = h("dl", { class: "facts" });
  const fact = (label, value) => facts.append(h("div", null, h("dt", { text: label }), h("dd", { text: value })));
  if (book.pages) fact("Length", `${number(book.pages)} pages`);
  if (book.genres) fact(book.genres.length > 1 ? "Genres" : "Genre", book.genres.join(", "));

  const i = dialogList.indexOf(book);
  const prev = dialogList[i - 1];
  const next = dialogList[i + 1];

  append(
    body,
    h("div", { class: "dialog-art" }, cover(book, { eager: true, cls: "dialog-cover" })),
    h(
      "div",
      { class: "dialog-info" },
      h("h2", { class: "dialog-title", id: "dialog-title" }, h("cite", { text: book.title })),
      h("p", { class: "dialog-author", text: book.author }),
      seriesText(book) ? h("p", { class: "dialog-series", text: seriesText(book) }) : null,
      h(
        "div",
        { class: "dialog-rating" },
        latest.status !== "read"
          ? h("span", { class: "tag", text: latest.status === "reading" ? "Reading now" : "Up next" })
          : rating != null
            ? [stars(rating, { size: "lg" }), h("span", { class: "rating-number", text: ratingText(rating) })]
            : h("span", { class: "muted", text: "Not rated" }),
        again || book.reread ? h("span", { class: "tag", text: again ? timesRead(reads.length) : "Reread" }) : null
      ),
      dialogPart("What it’s about", "dialog-synopsis", paragraphs(book.synopsis)),
      dialogPart("What I thought", "dialog-review", paragraphs(book.review)),
      latest.status === "read" || latest.status === "reading" ? readList(reads) : null,
      facts,
      book.goodreads
        ? h(
            "p",
            { class: "dialog-links" },
            h(
              "a",
              { class: "text-button", href: book.goodreads, target: "_blank", rel: "noopener noreferrer external" },
              book.goodreads.includes("/search?") ? "Find it on Goodreads" : "See it on Goodreads",
              h("span", { class: "visually-hidden", text: " (opens in a new tab)" })
            )
          )
        : null
    )
  );
  $(".dialog-info", body).scrollTop = 0;

  // Always in reach at the foot of the window, however long the text above.
  const nav = clear($("#dialog-nav"));
  nav.hidden = dialogList.length < 2;
  const step = (to, word) =>
    h(
      "button",
      { type: "button", class: "dialog-step", disabled: !to, "aria-label": to ? `${word} book: ${to.title}` : `${word} book`, on: { click: () => showBook(to) } },
      h("span", { class: "dialog-step-word", text: word }),
      to ? h("span", { class: "dialog-step-title", text: to.title }) : null
    );
  append(nav, step(prev, "Previous"), step(next, "Next"));
}

function showBook(book) {
  fillDialog(book);
  history.replaceState(null, "", `#/book/${book.id}`);
}

function openBook(book, { list, from } = {}) {
  // Previous and Next step through books, not reads, starting from where this
  // one was picked.
  const source = list && list.includes(book) ? list : data.books;
  dialogList = oncePerBook(source.filter((b) => b === book || bookKey(b) !== bookKey(book)));
  const dlg = dialog();
  const reveal = () => {
    fillDialog(book);
    if (!dlg.open) dlg.showModal();
  };
  if (location.hash !== `#/book/${book.id}`) {
    history.pushState(null, "", `#/book/${book.id}`);
    pushedHash = true;
  }
  if (from && document.startViewTransition && moving() && !dlg.open) {
    from.style.setProperty("view-transition-name", "book-opening");
    const vt = document.startViewTransition(() => {
      from.style.removeProperty("view-transition-name");
      reveal();
      $(".dialog-cover", dlg)?.style.setProperty("view-transition-name", "book-opening");
    });
    vt.finished.finally(() => $(".dialog-cover", dlg)?.style.removeProperty("view-transition-name"));
  } else {
    reveal();
  }
}

function closeBook() {
  const dlg = dialog();
  if (dlg.open) dlg.close();
}

function setupDialog() {
  const dlg = dialog();
  $("#dialog-close").addEventListener("click", closeBook);
  dlg.addEventListener("click", (e) => {
    if (e.target === dlg) closeBook(); // a click on the backdrop
  });
  dlg.addEventListener("keydown", (e) => {
    if (e.target.closest?.("input, select, textarea")) return;
    const i = dialogList.indexOf(dialogBook);
    if (e.key === "ArrowRight" && dialogList[i + 1]) showBook(dialogList[i + 1]);
    if (e.key === "ArrowLeft" && dialogList[i - 1]) showBook(dialogList[i - 1]);
  });
  dlg.addEventListener("close", () => {
    if (location.hash.startsWith("#/book/")) {
      if (pushedHash) history.back();
      else history.replaceState(null, "", location.pathname + location.search);
    }
    pushedHash = false;
  });
}

// ---------------------------------------------------------------- wrap-up

let wrap = null;
let pushedWrap = false;

function setupWrapUp() {
  wrap = setupWrap({
    data,
    today,
    onClose() {
      if (location.hash.startsWith("#/wrapped/")) {
        if (pushedWrap) history.back();
        else history.replaceState(null, "", location.pathname + location.search);
      }
      pushedWrap = false;
    },
  });
}

// From its last day on, a year's tab has a button for that year's wrap-up, at
// the address #/wrapped/2026.
function renderWrapButton(story) {
  const cta = clear($("#wrap-cta"));
  cta.hidden = !(story.count && wrapIsOut(story.year, today));
  if (cta.hidden) return;
  cta.append(
    h("a", {
      class: "button",
      href: `#/wrapped/${story.year}`,
      text: `See my ${story.year} wrap-up`,
      on: { click: () => (pushedWrap = true) },
    })
  );
}

// ---------------------------------------------------------------- routing

function selectYear(year, { animate = true } = {}) {
  currentYear = year;
  const years = yearsOf(data, today);
  renderYearTabs(years);
  const story = yearStory(data, year, today);
  renderShelf(story, { animate });
  renderWrapButton(story);
  renderNumbers(story);
}

function route() {
  const hash = location.hash;
  const wrapped = /^#\/wrapped\/(\d{4})$/.exec(hash);
  if (wrapped) {
    if (dialog().open) {
      pushedHash = false;
      closeBook();
    }
    wrap.show(wrapped[1]);
    return;
  }
  if (wrap.open) {
    pushedWrap = false;
    wrap.close();
  }
  const book = /^#\/book\/([a-z0-9-]{1,80})$/.exec(hash);
  if (book && byId.has(book[1])) {
    if (!dialog().open || dialogBook?.id !== book[1]) {
      const opened = byId.get(book[1]);
      dialogList = data.upNext.includes(opened) ? data.upNext : oncePerBook(data.books);
      fillDialog(dialogList.find((b) => bookKey(b) === bookKey(opened)) || opened);
      if (!dialog().open) dialog().showModal();
    }
    return;
  }
  if (dialog().open) {
    pushedHash = false;
    closeBook();
  }
  const year = /^#\/year\/(\d{4})$/.exec(hash);
  if (year && yearsOf(data, today).includes(year[1]) && year[1] !== currentYear) {
    selectYear(year[1]);
  }
}

// The header gets a rule once the page has scrolled, and the section link
// for whatever is in the middle of the screen is marked as the current one.
function watchScroll() {
  if (typeof IntersectionObserver !== "function") return;
  const root = document.documentElement;
  const sentinel = h("div", { class: "top-sentinel", "aria-hidden": "true" });
  document.body.prepend(sentinel);
  new IntersectionObserver(([e]) => root.classList.toggle("is-scrolled", !e.isIntersecting)).observe(sentinel);

  const nav = $("#site-nav");
  const showing = new Set();
  const mark = () => {
    const current = [...$("main").children].find((s) => showing.has(s.id) && !s.hidden);
    for (const a of nav.querySelectorAll("a")) {
      const on = Boolean(current) && a.getAttribute("href") === `#${current.id}`;
      if (on === (a.getAttribute("aria-current") === "true")) continue;
      a.toggleAttribute("aria-current", false);
      if (!on) continue;
      a.setAttribute("aria-current", "true");
    }
  };
  const spy = new IntersectionObserver(
    (entries) => {
      for (const e of entries) e.isIntersecting ? showing.add(e.target.id) : showing.delete(e.target.id);
      mark();
    },
    { rootMargin: "-40% 0px -55% 0px" }
  );
  for (const section of $("main").children) spy.observe(section);
}

// On small screens the section links open from a Menu button.
function setupMenu() {
  const menu = $("#menu-button");
  const nav = $("#site-nav");
  const set = (open) => {
    menu.setAttribute("aria-expanded", String(open));
    menu.textContent = open ? "Close" : "Menu";
    nav.classList.toggle("is-open", open);
  };
  menu.addEventListener("click", () => set(menu.getAttribute("aria-expanded") !== "true"));
  nav.addEventListener("click", (e) => e.target.closest("a") && set(false));
  document.addEventListener("click", (e) => !e.target.closest(".masthead") && set(false));
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !nav.classList.contains("is-open")) return;
    set(false);
    menu.focus();
  });
}

// Spine lettering and the timeline are measured to fit, so measure them again
// when the page changes width.
function watchWidth() {
  let width = $("main").clientWidth;
  let queued = 0;
  new ResizeObserver(() => {
    if ($("main").clientWidth === width) return;
    width = $("main").clientWidth;
    cancelAnimationFrame(queued);
    queued = requestAnimationFrame(refit);
  }).observe($("main"));
}

function refit() {
  fitSpines($("#bookcase"));
  if (packed) packTimeline(packed.list, packed.rows);
}

function watchMotion() {
  const set = () => document.documentElement.classList.toggle("motion", moving());
  set();
  motion.addEventListener?.("change", set);
}

// ------------------------------------------------------------------ start

function renderFooter() {
  const finished = data.books.filter((b) => b.status === "read");
  const first = finished[0]?.finished.slice(0, 4);
  const pages = finished.reduce((s, b) => s + (b.pages || 0), 0);
  $("#footer-total").textContent = first
    ? `${plural(finished.length, "book")} and ${number(pages)} pages since ${first}.`
    : "";
  if (data.generatedAt) {
    const d = data.generatedAt.slice(0, 10);
    $("#footer-updated").textContent = `List updated ${formatDay(d)}.`;
  }
}

async function start() {
  let res;
  try {
    [res] = await Promise.all([fetch("data.json", { cache: "no-cache" }), fontsReady()]);
    if (!res.ok) throw new Error(String(res.status));
    data = await res.json();
    if (!data || !Array.isArray(data.books)) throw new Error("bad data");
  } catch {
    const head = clear($("#year-head"));
    head.append(h("h1", { class: "year-line", text: "The bookshelf didn’t load." }), h("p", { class: "year-goal", text: "Refresh the page to try again." }));
    return;
  }
  data.goals = data.goals && typeof data.goals === "object" ? data.goals : {};
  if (!Array.isArray(data.upNext)) data.upNext = [];
  // Together, so a series on the shelf and in Up next keeps one colour.
  assignCloth([...data.books, ...data.upNext]);
  bookReads = readsByBook(data.books);
  for (const [i, book] of data.upNext.entries()) book.id = `up-next-${i + 1}`;
  byId = new Map([...data.books, ...data.upNext].map((b) => [b.id, b]));

  applySite(data.site);
  for (const id of ["shelf", "library"]) showSection(id);

  watchMotion();
  setupMenu();
  setupDialog();
  setupLibrary();
  setupWrapUp();
  watchScroll();
  for (const el of document.querySelectorAll(".section-title")) reveal(el);
  renderNow();
  renderUpNext();
  renderFavourites();
  renderReviews();
  renderLibrary();
  renderFooter();

  const fromHash = /^#\/(?:year|wrapped)\/(\d{4})$/.exec(location.hash);
  const years = yearsOf(data, today);
  selectYear(fromHash && years.includes(fromHash[1]) ? fromHash[1] : defaultYear(data, today));
  document.body.classList.add("is-ready");
  watchWidth();
  // Fonts that arrive late change how wide the lettering is.
  document.fonts?.addEventListener?.("loadingdone", refit);
  route();
  window.addEventListener("popstate", route);
  window.addEventListener("hashchange", route);
}

start();
