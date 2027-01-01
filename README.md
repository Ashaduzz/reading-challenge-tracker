# Ashad’s Books

The reading site at [ashadsbooks.site](https://ashadsbooks.site): every book
finished, how it was rated, when it was read, yearly goals and short reviews.

It is a static site with no server, no database and no runtime
dependencies. The whole site is built from three files in this repository:

| File                 | What it holds                                                   |
| -------------------- | --------------------------------------------------------------- |
| `books.json`         | Every book (read or reading now)                                |
| `site-settings.json` | What the owner sets in the editor: goals, hidden books, favourites, reviews, title, colours, sections |
| `covers.json`        | A chosen cover for some books; it always wins over other covers |

A fourth file, `series.json`, corrects the series or number of a book when
the automatic one is not what you want.

## What is on the page

- **Bookshelf and numbers**, one year at a time, switched by the year tabs: how
  many books were finished, against the goal and last year; a spine for each
  one; pages read, average rating and days per book; then books by month, the
  longest book, quickest read and most read author, genres and a timeline.
- **The year’s wrap-up**: story-sized pictures of the year to share or save
  as PNGs. Its button is in that year’s tab for one week, 31 December to
  6 January (also at `ashadsbooks.site/#/wrapped/2026` that week).
- **Reading now** and **Up next**, the books in progress and the ones marked
  “want to read” in BookOrbit.
- **Favourites**, the books picked in the editor, and **Reviews**.
- **All books**, each book once, with search, genre and year filters and
  sorting.

Selecting a book opens what is known about it: synopsis, review, a Goodreads
link and each time it was read, with that read's dates, pace and rating. Sections with nothing to show are left off, and the
editor can reorder or hide any of them.

## The owner editor

The site's owner signs in with GitHub on the editor page (a free Cloudflare
Worker at https://ashads-books-editor.ashaduzz.workers.dev, also reached from
https://ashadsbooks.site/edit; see `worker/README.md`) to change the site without touching any
files: yearly goals, hidden books, a Favourites shelf, reviews, genres,
rereads, covers and Goodreads links, books added by hand, the title, tagline
and "about me", the colour theme, and which sections show in which order.
Each save is one commit to `site-settings.json`, so every change can be seen
and undone in the repository history, and the site republishes about two
minutes later.

## Editing the books

Each book in `books.json` looks like this:

```json
{
  "title": "The Way of Kings",
  "author": "Brandon Sanderson",
  "status": "read",
  "date_started": "2024-12-27",
  "date_finished": "2025-01-23",
  "rating": 5,
  "genre": ["Fantasy"],
  "cover_url": "https://covers.openlibrary.org/b/id/14658316-L.jpg",
  "page_count": 1008,
  "reread": true,
  "review": "A few sentences about what I thought.\n\nA blank line starts a new paragraph."
}
```

- `status` is `read` or `reading`. A read book needs `date_finished`.
- `rating` is 0.25 to 5 in quarter steps.
- `review` is optional plain text (up to 4,000 characters). It shows when the
  book is opened, under “What I thought”, and in the Reviews section.
- `rereads` is an optional list of later reads, each with its own
  `date_finished` and optional `date_started` and `rating`. The book's own
  dates stay those of the first read; each reread has its own place on the
  shelf and timeline and counts toward that year's goal. The sync fills the
  list from BookOrbit's attempts.
- `synopsis` is what the book is about, as plain text. The sync fills it in
  (see below); one you type yourself, without a `synopsis_source`, is never
  replaced.
- `series` and `series_number` come from BookOrbit.
- Yearly goals and hidden books live in `site-settings.json` (the editor
  changes them): `"goals": { "2026": 50 }`, and `"hidden"` lists books by
  title and author that never show, even if BookOrbit has them as read.
  `"hidden_rereads"` leaves off single rereads and keeps the original read.

Pushing to `main` rebuilds and republishes the site.

## BookOrbit sync

Every hour, `.github/workflows/bookorbit-sync.yml` pulls books marked read or
reading in BookOrbit (books.ashadsbooks.site) into `books.json`, then
republishes the site if anything changed. It needs the `BOOKORBIT_API_KEY`
repository secret. Run it from Actions → “Sync books from BookOrbit” → Run
workflow. See the comment at the top of `scripts/bookorbit-sync.mjs` for
exactly what it changes. The sync never touches `site-settings.json`, and
reviews typed into `books.json` are never replaced.

### What a new book gets by itself

Mark a book as reading, read or want to read in BookOrbit, or type its title
and author into the owner editor, and the next hourly sync finds the rest:

| Detail           | Where it comes from, first match wins                         |
| ---------------- | ------------------------------------------------------------- |
| Cover            | One set in BookOrbit, `covers.json`, your ebook, Open Library |
| Goodreads link   | The Goodreads ID in BookOrbit, the ISBN, Open Library         |
| Synopsis         | BookOrbit's description, Open Library, Apple Books            |
| Series           | BookOrbit (`series.json` corrects it)                         |
| Genre            | BookOrbit, Apple Books                                        |
| Page count       | BookOrbit, Open Library                                       |

`scripts/synopsis.mjs` turns a publisher's description into the synopsis: it
removes markup, press quotes and sales copy, and skips text that is not in
English. A detail that can't be found is tried again every week. Goodreads
pages are never fetched, because its terms do not allow it; BookOrbit already
holds the description from its own metadata lookup. What is found for books
typed into the editor is kept in the `added_details` list in `books.json`.

## Building locally

Needs Node.js 22 or newer. There is nothing to install.

```bash
npm test          # data checks and sync tests
npm run build     # writes the site to dist/ (downloads covers once into .cache/)
npm run preview   # serves dist/ on http://localhost:4173
```

## How it is put together

- `site/` is the page itself: `index.html`, `styles.css`, `js/` (plain ES
  modules) and self-hosted Archivo and Literata fonts (SIL Open Font License).
- `scripts/build.mjs` checks every field of `books.json`
  (`scripts/site-data.mjs`), downloads each cover and serves it from this
  site, and writes `dist/data.json` for the page to read.
- `editor/` is the owner editor page, and `worker/` the Cloudflare Worker that
  serves it and saves `site-settings.json`.
- `.github/workflows/pages.yml` tests, builds and deploys to GitHub Pages.
  `check.yml` runs the same tests and build on pull requests.

## Security

The public site has no server code, accounts, forms or secrets, so there is
nothing on it to log in to or inject into. The editor is separate (its own
address, its own worker) and is described in `worker/README.md`. On top of
that:

- A strict Content Security Policy allows scripts, styles, fonts, images and
  data from this site only, blocks plugins, base-tag and form tricks, and
  turns on Trusted Types so the browser refuses any HTML-string write.
- All book text is put on the page with `textContent`, never parsed as HTML
  (`site/js/dom.js`), and every field is validated and length-capped at
  build time.
- Covers and fonts are served from this site, so visitors never load
  anything from another server, and pages send no referrer.
- Workflows pin every action to a commit SHA, give each job the least
  permissions it needs, and Dependabot proposes updates. The BookOrbit API
  key lives only in a repository secret.

GitHub Pages cannot set custom response headers, so the policy is delivered
by a `<meta>` tag. That covers everything above except `frame-ancestors`,
which only works as a header; the site has nothing to click-jack.

## History and license

[CHANGELOG.md](CHANGELOG.md) lists what changed and when.

This repository began as a fork of
[uxjulia/reading-challenge-tracker](https://github.com/uxjulia/reading-challenge-tracker),
an Express and React app by Julia Nguyen. The site has since been rebuilt from
scratch as a static page. Licensed under the MIT license (see `LICENSE`).
