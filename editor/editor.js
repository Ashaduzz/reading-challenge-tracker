// The owner editor: changes site-settings.json, the file the site build lays
// over books.json. Everything is built with h() (textContent only), and every
// save goes through cleanSettings(), the same checks the build and the worker
// run.

import { $, append, clear, h, svg } from "./dom.js";
import { load, save, SaveConflict, session, signIn, signOut, SignedOut } from "./backend.js";
import { bookKey, cleanSettings, formatSettings, SECTIONS, SETTINGS_LIMITS, THEMES } from "./lib/site-settings.js";

const state = {
  login: "",
  siteUrl: "",
  settings: null,
  savedText: "",
  sha: null,
  books: [],
  tab: "site",
  query: "",
  filter: "all",
  openEdit: null,
  saving: false,
};

const TABS = [
  { id: "site", name: "Site" },
  { id: "goals", name: "Goals" },
  { id: "books", name: "Books" },
  { id: "favourites", name: "Favourites" },
  { id: "add", name: "Add", label: "Add a book" },
];

// ------------------------------------------------------------- helpers

const app = () => $("#app");
const dirty = () => state.settings && formatSettings(state.settings) !== state.savedText;
const sameRef = (a, b) => bookKey(a) === bookKey(b);
const refOf = (book) => ({ title: book.title, author: book.author });

// Links that leave the editor go only to the site itself or a commit of the
// site's repository, both given by the worker.
function outLink(href, text) {
  const ok =
    (state.siteUrl && href === state.siteUrl) ||
    /^https:\/\/github\.com\/[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}\/commit\/[0-9a-f]{40}$/.test(href);
  if (!ok) return h("span", { text });
  const a = document.createElement("a");
  a.href = href;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  a.textContent = text;
  return a;
}

function field(label, input, hint) {
  const id = `f-${Math.random().toString(36).slice(2, 9)}`;
  input.id = id;
  return h(
    "div",
    { class: "field" },
    h("label", { for: id, class: "field-label", text: label }),
    input,
    hint ? h("p", { class: "field-hint", text: hint }) : null
  );
}

function textInput(value, { max, onInput, type = "text", placeholder } = {}) {
  return h("input", {
    type,
    value: value ?? "",
    maxlength: max || null,
    placeholder: placeholder || null,
    autocomplete: "off",
    spellcheck: type === "text" ? "true" : "false",
    on: { input: (e) => onInput?.(e.target.value) },
  });
}

function textArea(value, { max, rows = 5, onInput } = {}) {
  const el = h("textarea", { rows, maxlength: max || null, on: { input: (e) => onInput?.(e.target.value) } });
  el.value = value ?? "";
  return el;
}

function button(text, onClick, { quiet = false, small = false, label, disabled = false } = {}) {
  return h("button", {
    type: "button",
    class: ["button", quiet && "button-quiet", small && "button-small"],
    "aria-label": label || null,
    disabled,
    on: { click: onClick },
    text,
  });
}

const ICONS = {
  up: "M12 19V6M6 12l6-6 6 6",
  down: "M12 5v13M6 12l6 6 6-6",
  remove: "M7 7l10 10M17 7L7 17",
  star: "M12 3.8l2.5 5.3 5.8.7-4.3 4 1.2 5.7L12 16.6l-5.2 2.9L8 13.8l-4.3-4 5.8-.7z",
  eye: "M2.5 12S6 5.8 12 5.8 21.5 12 21.5 12 18 18.2 12 18.2 2.5 12 2.5 12zM12 9.2a2.8 2.8 0 100 5.6 2.8 2.8 0 000-5.6z",
  eyeOff: "M2.5 12S6 5.8 12 5.8 21.5 12 21.5 12 18 18.2 12 18.2 2.5 12 2.5 12zM4.5 19.5l15-15",
};

// A square button with a picture on it, so a row of controls fits beside a
// title on a phone. `label` says what it does, aloud and on hover.
function iconButton(icon, label, onClick, { disabled = false, on = null } = {}) {
  return h(
    "button",
    { type: "button", class: ["icon-button", on && "is-on"], "aria-label": label, title: label, disabled, on: { click: onClick } },
    svg("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, svg("path", { d: ICONS[icon] }))
  );
}

// One block of settings: what it is on the left, the controls on the right
// (or below, when there isn't room for both).
function panel(title, note, ...children) {
  return h(
    "section",
    { class: "panel" },
    h("div", { class: "panel-head" }, h("h2", { text: title }), note ? h("p", { class: "muted", text: note }) : null),
    h("div", { class: "panel-body" }, children)
  );
}

// Redraws part of the page without losing your place. The focus goes back to
// the control with the same name (so it follows a book you move), or else to
// the one now in the same spot.
function keepFocus(root, draw) {
  const controls = () => [...root.querySelectorAll("button, input, select, textarea")];
  const was = document.activeElement;
  const spot = controls().indexOf(was);
  const name = was?.getAttribute("aria-label");
  draw();
  if (spot < 0) return;
  const now = controls();
  let target = (name && now.find((el) => el.getAttribute("aria-label") === name)) || now[Math.min(spot, now.length - 1)];
  // At the top or bottom of a list the button you pressed is switched off.
  if (target?.disabled) target = target.closest(".row-actions")?.querySelector("button:not(:disabled)");
  target?.focus({ preventScroll: true });
}

function changed() {
  updateSaveBar();
}

function move(list, i, by) {
  const j = i + by;
  if (j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
}

// --------------------------------------------------------------- save bar

function updateSaveBar(message) {
  // The editor wears the colours picked for the site, so a new pick shows at once.
  const theme = state.settings?.theme;
  if (THEMES.some((t) => t.id === theme)) document.documentElement.dataset.theme = theme;
  const bar = $("#save-bar");
  const status = $("#save-status");
  const isDirty = dirty();
  // Out of the way until there is something to save or to say.
  bar.hidden = !state.settings || (!isDirty && !message && !state.saving);
  $("#save").disabled = !isDirty || state.saving;
  $("#discard").disabled = !isDirty || state.saving;
  if (message) {
    clear(status);
    append(status, message);
  } else if (state.saving) status.textContent = "Saving…";
  else status.textContent = isDirty ? "You have unsaved changes." : "Everything is saved.";
  bar.classList.toggle("is-dirty", isDirty);
}

async function doSave() {
  const { settings, warnings } = cleanSettings(state.settings);
  state.saving = true;
  updateSaveBar();
  try {
    const result = await save(settings, state.sha);
    state.sha = result.sha;
    state.settings = settings;
    state.savedText = formatSettings(settings);
    state.saving = false;
    const notes = [...warnings, ...(result.warnings || [])];
    updateSaveBar([
      "Saved. The site updates in about two minutes. ",
      result.commitUrl ? outLink(result.commitUrl, "See the change") : null,
      notes.length ? h("span", { class: "save-notes", text: ` Note: ${notes.join(" ")}` }) : null,
    ]);
    render();
  } catch (err) {
    state.saving = false;
    if (err instanceof SignedOut) {
      updateSaveBar("You were signed out, so nothing was saved. Sign in again; your changes are still here until you leave this page.");
      showSignIn("Your sign-in ran out. Your changes are kept on this page until you sign in again.");
      return;
    }
    if (err instanceof SaveConflict) {
      updateSaveBar("The settings were changed somewhere else since you opened the editor. Copy anything you need, then reload the page to get the latest.");
      return;
    }
    updateSaveBar(`Couldn’t save: ${err.message} Your changes are still here; try again.`);
  }
}

function discard() {
  const { settings } = cleanSettings(JSON.parse(state.savedText));
  state.settings = settings;
  state.openEdit = null;
  render();
  updateSaveBar("Changes discarded.");
}

// ------------------------------------------------------------------- site

function themeChoice(theme) {
  const input = h("input", {
    type: "radio",
    name: "theme",
    value: theme.id,
    checked: state.settings.theme === theme.id,
    on: {
      change: () => {
        state.settings.theme = theme.id;
        changed();
      },
    },
  });
  return h(
    "label",
    { class: "theme" },
    input,
    h("span", { class: `swatch swatch-${theme.id}`, "aria-hidden": "true" }, h("span"), h("span"), h("span")),
    h("span", { class: "theme-text" }, h("strong", { text: theme.name }), h("span", { class: "muted", text: theme.note }))
  );
}

// Which part of the page each section belongs to, as the site groups them.
const SECTION_SCOPE = {
  shelf: "Follows the year picked",
  numbers: "Follows the year picked",
  now: "Right now",
  next: "Right now",
  favourites: "All years",
  reviews: "All years",
  library: "All years",
};

function renderSite(root) {
  const s = state.settings;
  const sections = h("ol", { class: "rows" });
  const usualOrder = () => s.sections.every((x, i) => x.id === SECTIONS[i]?.id);
  const reset = button(
    "Use the usual order",
    () => {
      s.sections.sort((a, b) => SECTIONS.findIndex((x) => x.id === a.id) - SECTIONS.findIndex((x) => x.id === b.id));
      drawSections();
      changed();
    },
    { quiet: true, small: true }
  );
  const drawSections = () => keepFocus(sections, listSections);
  const listSections = () => {
    clear(sections);
    s.sections.forEach((section, i) => {
      const name = SECTIONS.find((x) => x.id === section.id)?.name || section.id;
      const box = h("input", {
        type: "checkbox",
        checked: section.show,
        on: {
          change: (e) => {
            section.show = e.target.checked;
            changed();
          },
        },
      });
      sections.append(
        h(
          "li",
          { class: "row" },
          h("label", { class: "check row-main" }, box, h("span", { class: "row-text" }, h("span", { text: name }), h("span", { class: "muted small", text: SECTION_SCOPE[section.id] || "" }))),
          h(
            "span",
            { class: "row-actions" },
            iconButton("up", `Move ${name} up`, () => (move(s.sections, i, -1), drawSections(), changed()), { disabled: i === 0 }),
            iconButton("down", `Move ${name} down`, () => (move(s.sections, i, 1), drawSections(), changed()), { disabled: i === s.sections.length - 1 })
          )
        )
      );
    });
    reset.disabled = usualOrder();
  };
  drawSections();

  append(
    root,
    panel(
      "Words",
      "Your site’s name, and anything you want to say about yourself.",
      field("Site title", textInput(s.text.title, { max: SETTINGS_LIMITS.title, onInput: (v) => ((s.text.title = v), changed()) })),
      field(
        "Tagline",
        textInput(s.text.tagline, { max: SETTINGS_LIMITS.tagline, onInput: (v) => ((s.text.tagline = v), changed()) }),
        "A short line under the title. Leave it empty for none."
      ),
      field(
        "About me",
        textArea(s.text.about, { max: SETTINGS_LIMITS.about, rows: 6, onInput: (v) => ((s.text.about = v), changed()) }),
        "Shown at the bottom of the page. Leave a blank line between paragraphs. Leave it empty to hide it."
      )
    ),
    panel(
      "Colours",
      "The editor changes with your pick, so you can see it before you save.",
      h("fieldset", { class: "themes" }, h("legend", { class: "visually-hidden", text: "Colour theme" }), THEMES.map(themeChoice))
    ),
    panel(
      "Sections",
      "The usual order goes from this year, to what you’re reading now, to every book. Untick a section to hide it. Reading now, Up next, Favourites and Reviews also hide themselves when they’re empty.",
      sections,
      h("div", null, reset),
      field(
        "Books on the Up next shelf",
        h("input", {
          type: "number",
          min: 1,
          max: SETTINGS_LIMITS.upNext,
          step: 1,
          inputmode: "numeric",
          value: s.up_next_count,
          class: "short",
          on: {
            input: (e) => {
              const n = Number(e.target.value);
              if (Number.isInteger(n) && n >= 1 && n <= SETTINGS_LIMITS.upNext) {
                s.up_next_count = n;
                changed();
              }
            },
          },
        }),
        `From your “want to read” books in BookOrbit, newest first. 1 to ${SETTINGS_LIMITS.upNext}.`
      )
    )
  );
}

// ------------------------------------------------------------------ goals

function renderGoals(root) {
  const goals = state.settings.goals;
  const list = h("ul", { class: "rows" });
  const years = Object.keys(goals).sort().reverse();
  for (const year of years) {
    const input = h("input", {
      type: "number",
      min: 1,
      max: SETTINGS_LIMITS.goal,
      step: 1,
      inputmode: "numeric",
      value: goals[year],
      "aria-label": `Goal for ${year}`,
      on: {
        input: (e) => {
          const n = Number(e.target.value);
          if (Number.isInteger(n) && n > 0 && n <= SETTINGS_LIMITS.goal) {
            goals[year] = n;
            changed();
          }
        },
      },
    });
    list.append(
      h(
        "li",
        { class: "row" },
        h("span", { class: "goal-year", text: year }),
        h("span", { class: "goal-input row-main" }, input, h("span", { class: "muted", text: "books" })),
        iconButton("remove", `Remove the ${year} goal`, () => (delete goals[year], render(), changed()))
      )
    );
  }
  if (!years.length) list.append(h("li", { class: "empty", text: "No goals yet." }));

  const next = String(Math.max(new Date().getFullYear(), ...years.map(Number)) + 1);
  const yearInput = h("input", { type: "number", min: 1900, max: 2200, step: 1, inputmode: "numeric", value: years.length ? next : String(new Date().getFullYear()) });
  const goalInput = h("input", { type: "number", min: 1, max: SETTINGS_LIMITS.goal, step: 1, inputmode: "numeric", value: 50 });
  const error = h("p", { class: "field-error", role: "alert" });
  const add = h(
    "form",
    {
      class: "inline-form",
      on: {
        submit: (e) => {
          e.preventDefault();
          const year = yearInput.value.trim();
          const n = Number(goalInput.value);
          if (!/^\d{4}$/.test(year)) return void (error.textContent = "Enter a year like 2028.");
          if (!Number.isInteger(n) || n < 1 || n > SETTINGS_LIMITS.goal) return void (error.textContent = `Enter a whole number of books from 1 to ${SETTINGS_LIMITS.goal}.`);
          goals[year] = n;
          render();
          changed();
        },
      },
    },
    field("Year", yearInput),
    field("Books", goalInput),
    h("button", { type: "submit", class: "button", text: "Add goal" })
  );

  append(
    root,
    panel("Reading goals", "How many books you want to finish each year. The shelf marks where the goal falls, and the headline says how you’re doing against it.", list),
    panel("Add a year", null, add, error)
  );
}

// ------------------------------------------------------------------ books

function editFor(book) {
  return state.settings.book_edits.find((e) => sameRef(e, book));
}

function ensureEdit(book) {
  let edit = editFor(book);
  if (!edit) {
    edit = refOf(book);
    state.settings.book_edits.push(edit);
  }
  return edit;
}

function tidyEdit(book) {
  const edits = state.settings.book_edits;
  const i = edits.findIndex((e) => sameRef(e, book));
  if (i !== -1 && Object.keys(edits[i]).length <= 2) edits.splice(i, 1);
}

const isHiddenBook = (book) => state.settings.hidden.some((x) => sameRef(x, book));
const isFavourite = (book) => state.settings.favourites.some((x) => sameRef(x, book));

function toggleHidden(book) {
  const list = state.settings.hidden;
  const i = list.findIndex((x) => sameRef(x, book));
  if (i === -1) list.push(refOf(book));
  else list.splice(i, 1);
}

const isThisReread = (hidden, book, reread) =>
  sameRef(hidden, book) &&
  (hidden.read_id != null && reread.read_id != null
    ? hidden.read_id === reread.read_id
    : hidden.date_finished === reread.date_finished);
const isHiddenReread = (book, reread) => state.settings.hidden_rereads.some((x) => isThisReread(x, book, reread));

function toggleReread(book, reread) {
  const list = state.settings.hidden_rereads;
  const i = list.findIndex((x) => isThisReread(x, book, reread));
  if (i !== -1) list.splice(i, 1);
  else list.push({ ...refOf(book), date_finished: reread.date_finished, ...(reread.read_id != null ? { read_id: reread.read_id } : {}) });
}

function toggleFavourite(book) {
  const list = state.settings.favourites;
  const i = list.findIndex((x) => sameRef(x, book));
  if (i !== -1) list.splice(i, 1);
  else if (list.length < SETTINGS_LIMITS.favourites) list.push(refOf(book));
  else return false;
  return true;
}

// Every book the editor knows about: books.json, books you added here, and
// hidden books that the sync keeps out of books.json.
function allBooks() {
  const list = state.books.map((b) => ({ ...b, kind: "library" }));
  for (const b of state.settings.added_books) {
    if (!list.some((x) => sameRef(x, b))) list.push({ ...b, review: b.review || "", genre: b.genre || [], kind: "added" });
  }
  for (const ref of state.settings.hidden) {
    if (!list.some((x) => sameRef(x, ref))) list.push({ ...ref, status: "read", review: "", genre: [], kind: "hidden-only" });
  }
  return list;
}

function editPanel(book) {
  const edit = editFor(book) || {};
  const set = (key, value, original) => {
    const e = ensureEdit(book);
    if (value === original || value === undefined) delete e[key];
    else e[key] = value;
    tidyEdit(book);
    changed();
  };
  const review = textArea("review" in edit ? edit.review : book.review, {
    rows: 7,
    max: 4000,
    onInput: (v) => set("review", v.trim() === book.review.trim() ? undefined : v, undefined),
  });
  const genres = textInput(("genre" in edit ? edit.genre : book.genre).join(", "), {
    max: 300,
    onInput: (v) => {
      const list = v.split(",").map((g) => g.trim()).filter(Boolean);
      set("genre", list.length && list.join("|") !== book.genre.join("|") ? list : undefined, undefined);
    },
  });
  const reread = h("input", {
    type: "checkbox",
    checked: "reread" in edit ? edit.reread : book.reread,
    on: { change: (e) => set("reread", e.target.checked === !!book.reread ? undefined : e.target.checked, undefined) },
  });
  const cover = textInput(edit.cover_url || "", {
    type: "url",
    max: 500,
    placeholder: "https://covers.openlibrary.org/b/id/…-L.jpg",
    onInput: (v) => set("cover_url", v.trim() || undefined, undefined),
  });
  const goodreads = textInput(edit.goodreads_url || "", {
    type: "url",
    max: 400,
    placeholder: book.goodreads_url || "https://www.goodreads.com/book/show/…",
    onInput: (v) => set("goodreads_url", v.trim() || undefined, undefined),
  });
  const reviewHint =
    book.review_source === "bookorbit"
      ? "This review comes from your BookOrbit personal review. Editing it here replaces it on the site only; BookOrbit keeps its own copy."
      : "Leave a blank line between paragraphs. Clear it to show no review.";
  return h(
    "div",
    { class: "edit-panel" },
    field("Review", review, reviewHint),
    field("Genres", genres, "Separate genres with commas. The first one is used for the genre chart."),
    h("label", { class: "check" }, reread, h("span", { text: "This was a reread" })),
    field("Cover image link", cover, "Paste an image link from Open Library or Google Books. Leave it empty to keep the automatic cover. A cover set in BookOrbit also works."),
    field("Goodreads link", goodreads, "Only needed if the automatic link goes to the wrong book."),
    editFor(book)
      ? button("Undo all my changes to this book", () => {
          state.settings.book_edits = state.settings.book_edits.filter((e) => !sameRef(e, book));
          render();
          changed();
        }, { quiet: true })
      : null
  );
}

const longDate = (iso) =>
  new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

// Each finished reread, with a switch to keep it off the site. The original
// read is never touched.
function rereadList(book) {
  return h(
    "ul",
    { class: "rereads", "aria-label": `Rereads of ${book.title}` },
    book.rereads.map((r) => {
      const hidden = isHiddenReread(book, r);
      const when = longDate(r.date_finished);
      return h(
        "li",
        { class: ["reread", hidden && "is-hidden"] },
        h("span", { class: "reread-text", text: `Reread, finished ${when}` }),
        hidden ? h("span", { class: "badge", text: "Hidden" }) : null,
        button(hidden ? "Show this reread" : "Hide this reread", () => (toggleReread(book, r), render(), changed()), {
          quiet: true,
          small: true,
          label: `${hidden ? "Show" : "Hide"} the reread of ${book.title} finished ${when}`,
        })
      );
    })
  );
}

function bookRow(book) {
  const key = bookKey(book);
  const hidden = isHiddenBook(book);
  const fav = isFavourite(book);
  const edited = !!editFor(book);
  const open = state.openEdit === key;
  const meta = [
    book.author,
    book.status === "reading" ? "reading now" : book.date_finished ? `finished ${book.date_finished.slice(0, 4)}` : null,
  ].filter(Boolean);
  const badges = [
    hidden && "Hidden",
    edited && "Edited here",
    book.kind === "added" && "Added by you",
    book.review && !("review" in (editFor(book) || {})) && "Has a review",
  ].filter(Boolean);

  return h(
    "li",
    { class: ["book", hidden && "is-hidden"] },
    h(
      "div",
      { class: "book-line" },
      h(
        "div",
        { class: "book-text" },
        h("cite", { class: "book-title", text: book.title }),
        h("span", { class: "muted", text: meta.join(", ") }),
        badges.length ? h("span", { class: "badges" }, badges.map((b) => h("span", { class: "badge", text: b }))) : null
      ),
      h(
        "span",
        { class: "row-actions" },
        book.kind !== "hidden-only"
          ? iconButton("star", `${fav ? "Remove" : "Add"} ${book.title} ${fav ? "from" : "to"} favourites`, () => {
              if (!toggleFavourite(book)) {
                updateSaveBar(`Favourites is full. It holds ${SETTINGS_LIMITS.favourites} books, so remove one first.`);
                return;
              }
              render();
              changed();
            }, { on: fav })
          : null,
        iconButton(hidden ? "eyeOff" : "eye", hidden ? `Show ${book.title} on the site` : `Hide ${book.title} from the site`, () => (toggleHidden(book), render(), changed())),
        book.kind === "library"
          ? h("button", {
              type: "button",
              class: "button button-quiet button-small",
              "aria-label": `${open ? "Close" : "Edit"} ${book.title}`,
              "aria-expanded": String(open),
              on: { click: () => ((state.openEdit = open ? null : key), render()) },
              text: open ? "Close" : "Edit",
            })
          : null,
        book.kind === "added"
          ? button("Delete", () => {
              state.settings.added_books = state.settings.added_books.filter((b) => !sameRef(b, book));
              state.settings.favourites = state.settings.favourites.filter((b) => !sameRef(b, book));
              render();
              changed();
            }, { quiet: true, small: true, label: `Delete ${book.title}, which you added here` })
          : null
      )
    ),
    book.rereads?.length && !hidden ? rereadList(book) : null,
    open ? editPanel(book) : null
  );
}

function matches(b) {
  const q = state.query.trim().toLowerCase();
  if (q && !`${b.title} ${b.author}`.toLowerCase().includes(q)) return false;
  if (state.filter === "hidden") return isHiddenBook(b);
  if (state.filter === "rereads") return !!b.rereads?.length;
  if (state.filter === "edited") return !!editFor(b) || b.kind === "added";
  if (state.filter === "favourites") return isFavourite(b);
  if (state.filter === "reviews") return !!(editFor(b)?.review ?? b.review);
  return true;
}

function renderBooks(root) {
  const books = allBooks().sort(
    (a, b) => (b.date_finished || "9999").localeCompare(a.date_finished || "9999") || a.title.localeCompare(b.title)
  );

  const search = h("input", {
    type: "search",
    value: state.query,
    maxlength: 100,
    placeholder: "Title or author",
    on: {
      input: (e) => {
        state.query = e.target.value;
        drawList();
      },
    },
  });
  const filter = h(
    "select",
    { on: { change: (e) => ((state.filter = e.target.value), drawList()) } },
    [
      ["all", "All books"],
      ["reviews", "With a review"],
      ["favourites", "Favourites"],
      ["rereads", "Read more than once"],
      ["hidden", "Hidden"],
      ["edited", "Changed here"],
    ].map(([v, t]) => h("option", { value: v, selected: state.filter === v, text: t }))
  );
  const list = h("ul", { class: "books" });
  const count = h("p", { class: "muted", role: "status" });
  function drawList() {
    clear(list);
    const shown = books.filter(matches);
    for (const b of shown) list.append(bookRow(b));
    if (!shown.length) list.append(h("li", { class: "empty", text: "No books match." }));
    count.textContent = `${shown.length} of ${books.length} books`;
  }
  drawList();

  append(
    root,
    panel(
      "Books",
      "Dates, ratings and read status come from BookOrbit, so change those there. Here you can write reviews and fix covers or links with Edit, add a book to your favourites with the star, and hide it with the eye.",
      h("div", { class: "toolbar" }, field("Search", search), field("Show", filter)),
      count,
      list
    )
  );
}

// ------------------------------------------------------------- favourites

function renderFavourites(root) {
  const favs = state.settings.favourites;
  const list = h("ol", { class: "rows" });
  favs.forEach((ref, i) => {
    list.append(
      h(
        "li",
        { class: "row" },
        h("span", { class: "fav-rank", text: String(i + 1) }),
        h("span", { class: "book-text row-main" }, h("cite", { class: "book-title", text: ref.title }), h("span", { class: "muted small", text: ref.author })),
        h(
          "span",
          { class: "row-actions" },
          iconButton("up", `Move ${ref.title} up`, () => (move(favs, i, -1), render(), changed()), { disabled: i === 0 }),
          iconButton("down", `Move ${ref.title} down`, () => (move(favs, i, 1), render(), changed()), { disabled: i === favs.length - 1 }),
          iconButton("remove", `Remove ${ref.title} from favourites`, () => (favs.splice(i, 1), render(), changed()))
        )
      )
    );
  });
  append(
    root,
    panel(
      "All-time favourites",
      `Shown on the site in this order, up to ${SETTINGS_LIMITS.favourites} books. Add more with the star in the Books tab.`,
      favs.length ? list : h("p", { class: "empty" }, "No favourites yet. ", button("Pick some in Books", () => selectTab("books"), { quiet: true, small: true }))
    )
  );
}

// ---------------------------------------------------------------- add book

function renderAdd(root) {
  const f = {
    title: textInput("", { max: 200 }),
    author: textInput("", { max: 160 }),
    status: h("select", null, h("option", { value: "read", text: "Finished" }), h("option", { value: "reading", text: "Reading now" })),
    started: h("input", { type: "date" }),
    finished: h("input", { type: "date" }),
    rating: h("input", { type: "number", min: 0.25, max: 5, step: 0.25, inputmode: "decimal" }),
    pages: h("input", { type: "number", min: 1, max: 19999, step: 1, inputmode: "numeric" }),
    genres: textInput("", { max: 300, placeholder: "Fantasy, Classics" }),
    review: textArea("", { rows: 5, max: 4000 }),
    cover: textInput("", { type: "url", max: 500, placeholder: "https://covers.openlibrary.org/b/id/…-L.jpg" }),
    goodreads: textInput("", { type: "url", max: 400, placeholder: "https://www.goodreads.com/book/show/…" }),
  };
  const error = h("div", { class: "field-error", role: "alert" });
  const finishedField = field("Finished on", f.finished);
  const ratingField = field("Your rating (0.25 to 5)", f.rating);
  f.status.addEventListener("change", () => {
    const reading = f.status.value === "reading";
    finishedField.hidden = reading;
    ratingField.hidden = reading;
  });

  const form = h(
    "form",
    {
      class: "add-form",
      novalidate: true,
      on: {
        submit: (e) => {
          e.preventDefault();
          const entry = {
            title: f.title.value,
            author: f.author.value,
            status: f.status.value,
            date_started: f.started.value || undefined,
            date_finished: f.status.value === "read" ? f.finished.value : undefined,
            rating: f.status.value === "read" && f.rating.value ? Number(f.rating.value) : undefined,
            page_count: f.pages.value ? Number(f.pages.value) : undefined,
            genre: f.genres.value.split(",").map((g) => g.trim()).filter(Boolean),
            review: f.review.value || undefined,
            cover_url: f.cover.value.trim() || undefined,
            goodreads_url: f.goodreads.value.trim() || undefined,
          };
          const problems = [];
          if (!entry.title.trim()) problems.push("Add the book’s title.");
          if (!entry.author.trim()) problems.push("Add the author.");
          if (entry.status === "read" && !entry.date_finished) problems.push("Add the date you finished it.");
          const { settings, warnings } = cleanSettings({ added_books: [entry] });
          if (!problems.length && !settings.added_books.length) problems.push(...warnings);
          const book = settings.added_books[0];
          if (!problems.length && allBooks().some((b) => sameRef(b, book)))
            problems.push("That book is already on your site. Find it in the Books tab to change it.");
          if (problems.length) {
            clear(error);
            append(error, problems.map((p) => h("p", { text: p })));
            return;
          }
          state.settings.added_books.push(book);
          clear(error);
          form.reset();
          changed();
          updateSaveBar([`Added “${book.title}”. `, warnings.length ? `Note: ${warnings.join(" ")} ` : "", "Save to put it on the site."]);
        },
      },
    },
    h("div", { class: "grid-2" }, field("Title", f.title), field("Author", f.author)),
    h("div", { class: "grid-3" }, field("Status", f.status), field("Started on", f.started), finishedField),
    h("div", { class: "grid-3" }, ratingField, field("Pages", f.pages), field("Genres", f.genres, "Separate with commas.")),
    field("Review", f.review, "Optional. Leave a blank line between paragraphs."),
    h("div", { class: "grid-2" }, field("Cover image link", f.cover, "Optional. Open Library or Google Books."), field("Goodreads link", f.goodreads, "Optional.")),
    error,
    h("button", { type: "submit", class: "button", text: "Add book" })
  );

  append(
    root,
    panel(
      "Add a book by hand",
      "For books that aren’t in BookOrbit. If you later mark the same book in BookOrbit, the BookOrbit copy is used and this one steps aside.",
      form
    )
  );
}

// ------------------------------------------------------------------ frame

function selectTab(id) {
  state.tab = id;
  state.openEdit = null;
  render();
  $(`#tab-${id}`)?.focus();
}

function render() {
  const tabs = $("#tabs");
  tabs.hidden = false;
  tabs.replaceChildren(
    ...TABS.map((t) =>
      h("button", {
        type: "button",
        id: `tab-${t.id}`,
        class: "tab",
        "aria-label": t.label || null,
        "aria-current": state.tab === t.id ? "page" : null,
        on: { click: () => selectTab(t.id) },
        text: t.name,
      })
    )
  );
  const root = app();
  keepFocus(root, () =>
    ({ site: renderSite, goals: renderGoals, books: renderBooks, favourites: renderFavourites, add: renderAdd })[state.tab](clear(root))
  );
}

function showSignIn(note) {
  const root = clear(app());
  $("#sign-out").hidden = true;
  $("#tabs").hidden = true;
  $("#who").textContent = "";
  append(
    root,
    h(
      "section",
      { class: "notice" },
      h("h1", { text: "Sign in to change your site" }),
      h("p", { text: note || "Only your GitHub accounts can sign in here. Changes are saved to the site’s settings file and show up on the site about two minutes later." }),
      button("Sign in with GitHub", signIn)
    )
  );
}

function showError(message) {
  append(clear(app()), h("section", { class: "notice" }, h("h1", { text: "The editor didn’t open" }), h("p", { text: message }), button("Try again", () => location.reload())));
}

async function start() {
  // The header wears this year's paint, like the site's.
  document.documentElement.dataset.paint = String(new Date().getFullYear() % 6);
  $("#save").addEventListener("click", doSave);
  $("#discard").addEventListener("click", discard);
  $("#sign-out").addEventListener("click", async () => {
    if (dirty() && !window.confirm("You have unsaved changes. Sign out anyway?")) return;
    await signOut();
    state.settings = null;
    updateSaveBar();
    showSignIn("Signed out.");
  });
  window.addEventListener("beforeunload", (e) => {
    if (dirty()) e.preventDefault();
  });

  const params = new URLSearchParams(location.search);
  if (params.has("denied")) history.replaceState(null, "", "/");

  let who;
  try {
    who = await session();
  } catch (err) {
    showError(err.message);
    return;
  }
  if (!who) {
    showSignIn(params.has("denied") ? "That GitHub account isn’t allowed to change this site. Sign in with one of your own accounts." : undefined);
    return;
  }

  try {
    const data = await load();
    const { settings } = cleanSettings(data.settings);
    state.login = who.login;
    state.siteUrl = typeof data.siteUrl === "string" ? data.siteUrl : "";
    state.settings = settings;
    state.savedText = formatSettings(settings);
    state.sha = data.sha;
    state.books = Array.isArray(data.books) ? data.books : [];
  } catch (err) {
    if (err instanceof SignedOut) return showSignIn();
    showError(err.message);
    return;
  }

  $("#who").replaceChildren(h("span", { class: "who-name", text: `Signed in as ${state.login}` }), state.siteUrl ? outLink(state.siteUrl, "View the site") : "");
  $("#sign-out").hidden = false;
  render();
  updateSaveBar();
}

start();
