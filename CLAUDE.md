# CLAUDE.md

Guidance for Claude Code in this repository.

## What this is

Ashad’s Books, a static reading site published to GitHub Pages at
ashadsbooks.site. No server, no database, no npm dependencies.

- `books.json`: goals and all books. Edited by hand and by the BookOrbit sync.
- `covers.json`: chosen covers that win over automatic ones (matched by title
  and author). Only a custom cover set in BookOrbit beats them.
- `covers/bookorbit/`: covers the sync downloaded from BookOrbit (it needs the
  API key, so they are committed). The sync deletes files no book uses.
- `site/`: the page (`index.html`, `styles.css`, `js/*.js`, `fonts/`).
- `scripts/build.mjs`: validates data (`site-data.mjs`), self-hosts covers,
  writes `dist/`.
- `scripts/bookorbit-sync.mjs`: pulls read/reading books and Joy's edits
  (dates, ratings, personal reviews) from BookOrbit.
- `scripts/book-extras.mjs`: picks each book's best cover and Goodreads link
  (ranking is documented at the top of the file).

## Commands

```bash
npm test         # node --test scripts/*.test.mjs
npm run build    # dist/ (OFFLINE=1 to use only cached covers)
npm run preview  # http://localhost:4173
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
- Never fetch or scrape goodreads.com: links are built from IDs and ISBNs.
