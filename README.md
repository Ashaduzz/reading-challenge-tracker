# Ashad’s Books

The reading site at [ashadsbooks.site](https://ashadsbooks.site): every book
finished, how it was rated, when it was read, yearly goals and short reviews.

It is a static site with no server, no database, no login and no runtime
dependencies. The whole site is built from two files in this repository:

| File          | What it holds                                                   |
| ------------- | --------------------------------------------------------------- |
| `books.json`  | Yearly goals and every book (read or reading now)              |
| `covers.json` | A chosen cover for some books; it always wins over other covers |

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
- `review` is optional plain text (up to 4,000 characters). It shows on the
  book and in the “What I thought” section.
- Yearly goals live at the top: `"goals": { "2026": 50, "2027": 54 }`.
- To keep a book off the site for good (even if BookOrbit has it as read or
  reading), list it under `"hidden"` at the top with its title and author.

Pushing to `main` rebuilds and republishes the site.

## BookOrbit sync

`.github/workflows/bookorbit-sync.yml` pulls books marked read or reading in
BookOrbit (books.ashadsbooks.site) into `books.json`, then republishes the
site. It needs the `BOOKORBIT_API_KEY` repository secret. Run it from
Actions → “Sync books from BookOrbit” → Run workflow. See the comment at the
top of `scripts/bookorbit-sync.mjs` for exactly what it changes. Reviews and
goals you add are never touched by the sync.

## Building locally

Needs Node.js 22 or newer. There is nothing to install.

```bash
npm test          # data checks and sync tests
npm run build     # writes the site to dist/ (downloads covers once into .cache/)
npm run preview   # serves dist/ on http://localhost:4173
```

## How it is put together

- `site/` is the page itself: `index.html`, `styles.css`, `js/` (plain ES
  modules) and self-hosted Literata fonts (SIL Open Font License).
- `scripts/build.mjs` checks every field of `books.json`
  (`scripts/site-data.mjs`), downloads each cover and serves it from this
  site, and writes `dist/data.json` for the page to read.
- `.github/workflows/pages.yml` tests, builds and deploys to GitHub Pages.
  `check.yml` runs the same tests and build on pull requests.

## Security

The site has no server code, accounts, forms or secrets, so there is nothing
to log in to or inject into. On top of that:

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

Licensed under the MIT license (see `LICENSE`).
