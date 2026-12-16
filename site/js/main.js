import { $, append, clear, h, svg } from "./dom.js";
import {
  assignCloth,
  daysBetween,
  defaultYear,
  formatDay,
  monthName,
  number,
  plural,
  ratingText,
  todayIso,
  yearNumbers,
  yearOf,
  yearStory,
  yearsOf,
} from "./books.js";

const motion = window.matchMedia("(prefers-reduced-motion: no-preference)");
const moving = () => motion.matches;
const today = todayIso();

let data = null;
let byId = new Map();
let currentYear = null;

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

function book3d(book, { size = 240, eager = false } = {}) {
  const depth = Math.round(Math.min(64, Math.max(14, (book.pages || 320) / 14)) * (size / 240));
  return h(
    "div",
    {
      class: "book3d",
      style: {
        "--bw": `${size}px`,
        "--bh": `${Math.round(size / (book.coverRatio || 0.66))}px`,
        "--depth": `${depth}px`,
        "--cloth": book.cloth,
        "--cloth-dark": book.clothDark,
      },
    },
    h(
      "div",
      { class: "book3d-body" },
      h("div", { class: "book3d-face book3d-front" }, coverArt(book, { eager })),
      h("div", { class: "book3d-face book3d-spine" }),
      h("div", { class: "book3d-face book3d-pages" }),
      h("div", { class: "book3d-face book3d-back" })
    )
  );
}

function tilt(el) {
  if (!window.matchMedia("(hover: hover)").matches) return;
  el.addEventListener("pointermove", (e) => {
    if (!moving()) return;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    el.style.setProperty("--ry", `${-22 + x * 34}deg`);
    el.style.setProperty("--rx", `${y * -12}deg`);
  });
  el.addEventListener("pointerleave", () => {
    el.style.removeProperty("--ry");
    el.style.removeProperty("--rx");
  });
}

function countUp(el, to, duration) {
  if (!moving() || to === 0) {
    el.textContent = number(to);
    return;
  }
  const start = performance.now();
  const step = (t) => {
    const p = Math.min(1, (t - start) / duration);
    const eased = 1 - (1 - p) ** 3;
    el.textContent = number(Math.round(to * eased));
    if (p < 1) requestAnimationFrame(step);
  };
  el.textContent = "0";
  requestAnimationFrame(step);
}

function bookLabel(book) {
  const bits = [`${book.title} by ${book.author}`];
  if (book.status === "reading") bits.push("reading now");
  if (book.rating != null) bits.push(`rated ${ratingText(book.rating)} of 5`);
  if (book.finished) bits.push(`finished ${formatDay(book.finished)}`);
  return bits.join(", ");
}

// ------------------------------------------------------------------- shelf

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
  if (goalText) lines.push(h("p", { class: "year-goal", text: goalText }));
  return { lines, count };
}

function renderShelf(story, { animate }) {
  const head = clear($("#year-head"));
  const { lines, count } = headline(story);
  append(head, lines);

  const shelf = clear($("#bookcase"));
  shelf.classList.toggle("is-arriving", animate && moving());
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
          pointerenter: () => caption(book),
          focus: () => caption(book),
        },
      },
      h("span", { class: "spine-title", text: book.title })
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

  countUp(count, story.count, Math.min(1600, 300 + story.count * 22));
  caption(null, story);
}

function goalMark(story, n) {
  return h(
    "li",
    { class: "slot slot-goal", style: { "--i": n } },
    h("span", { class: "goal-mark", text: `Goal ${n}` })
  );
}

function caption(book, story) {
  const el = clear($("#shelf-caption"));
  if (!book) {
    el.append(
      h(
        "span",
        { class: "caption-hint" },
        story && story.count === 0
          ? "Finished books will line up here."
          : "Point at a spine to see the book, or select it to open it."
      )
    );
    return;
  }
  append(
    el,
    h("cite", { class: "caption-title", text: book.title }),
    h("span", { class: "caption-author", text: book.author }),
    book.rating != null ? stars(book.rating, { size: "sm" }) : null,
    h("span", { class: "caption-date", text: `Finished ${formatDay(book.finished, { year: false })}` }),
    book.reread ? h("span", { class: "caption-tag", text: "Reread" }) : null
  );
}

// ---------------------------------------------------------- owner choices
//
// site-settings.json (written by the owner editor) can retitle the site, add
// a tagline and an "about me", pick a colour theme and reorder or hide
// sections. The build bakes the title and theme into the HTML; this repeats
// them so a stale cached page still matches its data.

const SECTION_IDS = ["shelf", "now", "favourites", "numbers", "reviews", "library"];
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
    list.append(
      h(
        "li",
        { class: "favourite" },
        h(
          "button",
          {
            type: "button",
            class: "favourite-book",
            "aria-label": bookLabel(book),
            on: { click: (e) => openBook(book, { list: favourites, from: e.currentTarget.querySelector(".book3d-front") }) },
          },
          book3d(book, { size: 130 })
        ),
        h("cite", { class: "favourite-title", text: book.title }),
        h("span", { class: "favourite-author", text: book.author }),
        book.rating != null ? stars(book.rating, { size: "sm" }) : null
      )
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
    const model = book3d(book, { size: 150 });
    const button = h(
      "button",
      { type: "button", class: "now-book", "aria-label": `${book.title} by ${book.author}, reading now`, on: { click: (e) => openBook(book, { list: reading, from: e.currentTarget.querySelector(".book3d-front") }) } },
      model
    );
    list.append(
      h(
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
      )
    );
  }
}

// ---------------------------------------------------------------- numbers

let numbersObserver = null;

function renderNumbers(story) {
  $("#numbers-title").textContent = `${story.year} in numbers`;
  const body = clear($("#numbers-body"));
  body.classList.remove("is-waiting", "is-dropping");
  if (!story.count) {
    body.append(h("p", { class: "empty", text: "Numbers show up once the first book of the year is finished." }));
    return;
  }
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

  const ledger = h("dl", { class: "ledger" });
  const entry = (label, value, note) =>
    ledger.append(h("div", { class: "ledger-row" }, h("dt", { text: label }), h("dd", null, h("span", { class: "ledger-value", text: value }), note ? h("span", { class: "ledger-note", text: note }) : null)));
  entry("Pages read", number(n.pages));
  if (n.averageRating != null) entry("Average rating", n.averageRating.toFixed(2), "out of 5");
  if (n.averageDays != null) entry("Days per book", n.averageDays.toFixed(1), "on average, start to finish");
  if (n.longest) entry("Longest book", `${number(n.longest.pages)} pages`, n.longest.title);
  if (n.quickest) entry("Quickest read", plural(n.quickest.days, "day"), n.quickest.book.title);
  if (n.topAuthor) entry("Most read author", n.topAuthor.name, plural(n.topAuthor.count, "book"));

  const most = n.genres[0][1];
  const genres = h("ul", { class: "bars", "aria-label": "Books by genre" });
  for (const [name, count] of n.genres) {
    genres.append(
      h(
        "li",
        { class: "bar" },
        h("span", { class: "bar-name", text: name }),
        h("span", { class: "bar-track", "aria-hidden": "true" }, h("span", { class: "bar-fill", style: { "--share": count / most } })),
        h("span", { class: "bar-count", text: count })
      )
    );
  }

  append(
    body,
    h("figure", { class: "months-figure" }, months, h("figcaption", { text: "Each block is a book, stacked in the month I finished it. Longer books are wider." })),
    h("div", { class: "numbers-side" }, ledger, h("h3", { class: "side-title", text: "By genre" }), genres)
  );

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

// ---------------------------------------------------------------- reviews

function renderReviews() {
  const reviewed = data.books
    .filter((b) => b.review)
    .sort((a, b) => (b.finished || b.started || "").localeCompare(a.finished || a.started || ""));
  const list = clear($("#review-list"));
  if (!reviewed.length) {
    list.append(h("li", { class: "empty", text: "No reviews yet. They’ll appear here as I write them." }));
    return;
  }
  for (const book of reviewed) {
    list.append(
      h(
        "li",
        { class: "review" },
        h("button", { type: "button", class: "review-cover", "aria-label": `Open ${book.title}`, on: { click: (e) => openBook(book, { list: reviewed, from: e.currentTarget }) } }, coverArt(book)),
        h(
          "article",
          { class: "review-body" },
          h("h3", { class: "review-title" }, h("cite", { text: book.title })),
          h("p", { class: "review-meta" }, h("span", { text: book.author }), book.rating != null ? stars(book.rating, { size: "sm" }) : null),
          h("blockquote", { class: "review-text" }, book.review.map((p) => h("p", { text: p })))
        )
      )
    );
  }
}

// ---------------------------------------------------------------- library

const libraryState = { q: "", genre: "", year: "", sort: "recent" };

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
}

function libraryBooks() {
  const q = libraryState.q.trim().toLowerCase();
  let list = data.books.filter((b) => {
    if (q && !`${b.title} ${b.author}`.toLowerCase().includes(q)) return false;
    if (libraryState.genre && !(b.genres || []).includes(libraryState.genre)) return false;
    if (libraryState.year === "reading") return b.status === "reading";
    if (libraryState.year && yearOf(b) !== libraryState.year) return false;
    return true;
  });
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
  $("#library-count").textContent = list.length === data.books.length ? `All ${plural(list.length, "book")}` : `${plural(list.length, "book")} match`;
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
  for (const book of list) {
    grid.append(
      h(
        "li",
        { class: "card" },
        h(
          "button",
          { type: "button", class: "card-button", "aria-label": bookLabel(book), on: { click: (e) => openBook(book, { list, from: e.currentTarget.querySelector(".card-cover") }) } },
          h("span", { class: "card-cover", style: { "--cloth": book.cloth } }, coverArt(book)),
          h("span", { class: "card-title", text: book.title }),
          h("span", { class: "card-author", text: book.author }),
          h(
            "span",
            { class: "card-meta" },
            book.status === "reading" ? h("span", { class: "tag", text: "Reading now" }) : [book.rating != null ? stars(book.rating, { size: "sm" }) : null, h("span", { class: "card-date", text: formatDay(book.finished) })]
          )
        )
      )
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

function fillDialog(book) {
  dialogBook = book;
  const body = clear($("#dialog-body"));
  const model = book3d(book, { size: window.innerWidth < 640 ? 170 : 240, eager: true });
  tilt(model);

  const facts = h("dl", { class: "facts" });
  const fact = (label, value) => facts.append(h("div", null, h("dt", { text: label }), h("dd", { text: value })));
  if (book.started) fact("Started", formatDay(book.started));
  if (book.finished) fact("Finished", formatDay(book.finished));
  if (book.started && book.finished) {
    const days = daysBetween(book.started, book.finished) + 1;
    fact("Took", plural(days, "day"));
    if (book.pages) fact("Pace", `${number(Math.round(book.pages / days))} pages a day`);
  } else if (book.started) {
    fact("Reading for", plural(daysBetween(book.started, today) + 1, "day"));
  }
  if (book.pages) fact("Length", `${number(book.pages)} pages`);
  if (book.genres) fact(book.genres.length > 1 ? "Genres" : "Genre", book.genres.join(", "));

  const i = dialogList.indexOf(book);
  const prev = dialogList[i - 1];
  const next = dialogList[i + 1];

  append(
    body,
    h("div", { class: "dialog-art" }, model),
    h(
      "div",
      { class: "dialog-info" },
      h("h2", { class: "dialog-title", id: "dialog-title" }, h("cite", { text: book.title })),
      h("p", { class: "dialog-author", text: book.author }),
      h(
        "div",
        { class: "dialog-rating" },
        book.status === "reading"
          ? h("span", { class: "tag", text: "Reading now" })
          : book.rating != null
            ? [stars(book.rating, { size: "lg" }), h("span", { class: "rating-number", text: ratingText(book.rating) })]
            : h("span", { class: "muted", text: "Not rated" }),
        book.reread ? h("span", { class: "tag", text: "Reread" }) : null
      ),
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
        : null,
      h(
        "section",
        { class: "dialog-review", "aria-label": "My review" },
        book.review
          ? book.review.map((p) => h("p", { text: p }))
          : h("p", { class: "muted", text: book.status === "reading" ? "Still reading. Thoughts to follow." : "No review written for this one yet." })
      ),
      dialogList.length > 1
        ? h(
            "nav",
            { class: "dialog-nav", "aria-label": "More books" },
            h("button", { type: "button", class: "text-button", disabled: !prev, on: { click: () => prev && showBook(prev) } }, "Previous book"),
            h("button", { type: "button", class: "text-button", disabled: !next, on: { click: () => next && showBook(next) } }, "Next book")
          )
        : null
    )
  );
}

function showBook(book) {
  fillDialog(book);
  history.replaceState(null, "", `#/book/${book.id}`);
}

function openBook(book, { list, from } = {}) {
  dialogList = list && list.includes(book) ? list : data.books;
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
      $(".book3d-front", dlg)?.style.setProperty("view-transition-name", "book-opening");
    });
    vt.finished.finally(() => $(".book3d-front", dlg)?.style.removeProperty("view-transition-name"));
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

// ---------------------------------------------------------------- routing

function selectYear(year, { animate = true } = {}) {
  currentYear = year;
  const years = yearsOf(data, today);
  renderYearTabs(years);
  const story = yearStory(data, year, today);
  renderShelf(story, { animate });
  renderNumbers(story);
}

function route() {
  const hash = location.hash;
  const book = /^#\/book\/([a-z0-9-]{1,80})$/.exec(hash);
  if (book && byId.has(book[1])) {
    if (!dialog().open || dialogBook?.id !== book[1]) {
      dialogList = data.books;
      fillDialog(byId.get(book[1]));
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

// Fireflies over the shelf, at random spots and speeds.
function addMotes() {
  if (!moving()) return;
  const layer = h("div", { class: "motes", "aria-hidden": "true" });
  for (let i = 0; i < 14; i += 1) {
    layer.append(
      h("span", {
        class: "mote",
        style: {
          "--x": `${Math.round(Math.random() * 100)}%`,
          "--s": `${(2 + Math.random() * 2.5).toFixed(1)}px`,
          "--t": `${(9 + Math.random() * 9).toFixed(1)}s`,
          "--d": `${(-Math.random() * 14).toFixed(1)}s`,
          "--sway": `${Math.round((Math.random() - 0.5) * 120)}px`,
        },
      })
    );
  }
  $("#shelf").prepend(layer);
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
    res = await fetch("data.json", { cache: "no-cache" });
    if (!res.ok) throw new Error(String(res.status));
    data = await res.json();
    if (!data || !Array.isArray(data.books)) throw new Error("bad data");
  } catch {
    const head = clear($("#year-head"));
    head.append(h("h1", { class: "year-line", text: "The bookshelf didn’t load." }), h("p", { class: "year-goal", text: "Refresh the page to try again." }));
    return;
  }
  data.goals = data.goals && typeof data.goals === "object" ? data.goals : {};
  assignCloth(data.books);
  byId = new Map(data.books.map((b) => [b.id, b]));

  applySite(data.site);
  for (const id of ["shelf", "numbers", "reviews", "library"]) showSection(id);

  setupDialog();
  setupLibrary();
  addMotes();
  renderNow();
  renderFavourites();
  renderReviews();
  renderLibrary();
  renderFooter();

  const fromHash = /^#\/year\/(\d{4})$/.exec(location.hash);
  const years = yearsOf(data, today);
  selectYear(fromHash && years.includes(fromHash[1]) ? fromHash[1] : defaultYear(data, today));
  document.body.classList.add("is-ready");
  route();
  window.addEventListener("popstate", route);
  window.addEventListener("hashchange", route);
}

start();
