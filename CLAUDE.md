# CLAUDE.md

Guidance for Claude Code in this repository.

## What this is

Ashad’s Books, a static reading site published to GitHub Pages at
ashadsbooks.site. No server, no database, no npm dependencies.

- `books.json`: goals and all books. Edited by hand and by the BookOrbit sync.
- `covers.json`: chosen covers that always win (matched by title and author).
- `site/`: the page (`index.html`, `styles.css`, `js/*.js`, `fonts/`).
- `scripts/build.mjs`: validates data (`site-data.mjs`), self-hosts covers,
  writes `dist/`.
- `scripts/bookorbit-sync.mjs`: pulls read/reading books from BookOrbit.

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
- The sync only adds books, and never edits hand-added entries except moving
  reading to read. Extra fields such as `review` must survive the sync.
