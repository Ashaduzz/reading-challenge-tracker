# CLAUDE.md

Guidance for Claude Code in this repository.

## What this is

Ashad’s Books, a static reading site published to GitHub Pages at
ashadsbooks.site. No server, no database, no npm dependencies.

- `books.json`: all books. Edited by hand and by the BookOrbit sync.
- `site-settings.json`: what Joy changes in the owner editor: goals, hidden
  books, favourites, reviews and other per-book edits, hand-added books, site
  title/tagline/about, colour theme, section order. Checked by
  `scripts/site-settings.mjs` and laid over books.json at build time by
  `scripts/apply-settings.mjs`. Editor choices win over books.json.
- `editor/` + `worker/`: the owner editor page and the Cloudflare Worker that
  serves it behind a GitHub sign-in (GitHub App, allow-listed account ids) and
  saves site-settings.json. Setup is in `worker/README.md`; deployed by
  `.github/workflows/editor-deploy.yml`. Live at
  ashads-books-editor.ashaduzz.workers.dev; `site/edit/index.html` makes
  ashadsbooks.site/edit forward there (update both if the address changes).
- `covers.json`: chosen covers that win over automatic ones (matched by title
  and author). Only a custom cover set in BookOrbit beats them.
- `covers/bookorbit/`: covers the sync downloaded from BookOrbit (it needs the
  API key, so they are committed). The sync deletes files no book uses.
- `site/`: the page (`index.html`, `styles.css`, `js/*.js`, `fonts/`). Each
  year has its own wall colour (`--paint`, by year modulo 6; `editor.css` keeps
  a copy). `js/fit.js` sizes spine titles and packs the timeline so nothing is
  cut off; keep it that way from 320px wide up.
- `site/js/wrap.js`: the year wrap-up, drawn on 1080×1920 canvases and shared
  or saved as PNGs. `wrapUp` in `books.js` works out what it says. A year's
  wrap-up (button in its tab, and `#/wrapped/<year>`) is out for one week, from
  31 December of that year to 6 January (`wrapIsOut`).
- `scripts/build.mjs`: validates data (`site-data.mjs`), self-hosts covers,
  writes `dist/`.
- `scripts/bookorbit-sync.mjs`: pulls read/reading books and Joy's edits
  (dates, ratings, personal reviews) from BookOrbit.
- `scripts/book-extras.mjs`: picks each book's best cover, Goodreads link,
  synopsis, series, genre and page count (rankings are documented at the top
  of the file). `synopsis.mjs` cleans publisher descriptions,
  `cover-lookup.mjs` asks Open Library, `apple-books.mjs` asks Apple Books.
- `series.json`: corrections only; series come from BookOrbit by themselves.

## Commands

```bash
npm test         # node --test scripts/*.test.mjs
npm run build    # dist/ (OFFLINE=1 to use only cached covers)
npm run preview  # http://localhost:4173
node scripts/build-editor.mjs   # editor -> worker/public (served by the worker)
```

## Rules

- Never use `innerHTML`, `insertAdjacentHTML`, `document.write` or inline
  scripts/styles. Build DOM with `h()`/`svg()` from `site/js/dom.js`. The
  CSP enforces Trusted Types and would break the page anyway.
- Keep the CSP in `site/index.html` strict: everything `'self'`. Do not add
  third-party scripts, fonts, analytics or image hosts. New cover hosts go in
  `COVER_HOSTS` in `scripts/site-data.mjs` (they are only fetched at build).
- Pin GitHub Actions to full commit SHAs with the version in a comment.
- Every animation needs a `prefers-reduced-motion` fallback.
- BookOrbit is the source for what Joy sets there: for every book it has as
  read or reading, its status (reading to read only), dates and rating replace
  the ones in books.json, hand-added books included. A value BookOrbit lacks
  never wipes one in books.json. A review typed into books.json is never
  replaced. Extra fields such as `reread` and `genre` must survive the sync.
- Nothing about a new book should need typing by hand. `synopsis` in books.json
  is plain text (blank line between paragraphs); one without a
  `synopsis_source` was typed by Joy and is never replaced. What is found for
  books added in the editor goes in books.json's `added_details`.
- A reread never moves a book: its own dates are its earliest dated read in
  BookOrbit's reading history, and later reads go in its `rereads` list. The
  build turns each one into its own entry (`expandRereads`) unless
  `hidden_rereads` in site-settings.json lists it. The shelf and timeline show
  every entry; All books and the book pop-up show the book once, with its reads
  listed (`readsByBook` in site/js/books.js).
- Never fetch or scrape goodreads.com: links are built from IDs and ISBNs.
- The editor worker writes only `site-settings.json`, always after
  `cleanSettings()`. Keep `scripts/site-settings.mjs` and `site-data.mjs` free
  of Node imports: the editor and the worker run them too. The sync never
  writes site-settings.json.
