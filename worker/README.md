# The owner editor

`editor/` is a small page for changing the site without editing files. This
worker serves it on Cloudflare Workers (free plan: 100,000 requests a day,
far more than one person needs) behind a GitHub sign-in, and saves what you
change to `site-settings.json`. Every save is one commit, so the repository
history shows each change and any change can be undone.

## How it is kept safe

- **Who can sign in.** Only the GitHub accounts whose numeric ids are in
  `ALLOWED_GITHUB_IDS` (`wrangler.toml`). Anyone else is turned away after
  GitHub's sign-in, and removing an id locks that account out at once, even
  mid-session. GitHub's own password, 2-step verification and passkeys
  protect the sign-in.
- **What it can change.** It is a GitHub App installed on this one
  repository with one permission, Contents. For each save it asks GitHub for
  a token that lasts an hour and can only write contents, and it only ever
  writes `site-settings.json`, after the same checks the site build runs
  (`scripts/site-settings.mjs`: unknown keys dropped, text cleaned and
  length-capped, links only to Goodreads and allowed cover hosts). It cannot
  change workflows (that needs a permission it doesn't have), secrets, or
  any other file.
- **Your GitHub sign-in token** is used once to learn which account signed
  in, then revoked. The browser never holds a GitHub key.
- **Sessions** are a signed cookie (`HttpOnly`, `Secure`,
  `SameSite=Strict`, `__Host-`) that lasts 8 hours. API calls also need a
  custom header and a same-origin request, so another site can't make your
  browser save anything. The session key is regenerated on every deploy,
  which signs everyone out.
- **The page** sends a strict Content Security Policy (scripts, styles and
  data from itself only, Trusted Types on), can't be framed, and builds
  everything with `textContent`.

## One-time setup

1. **Cloudflare** (free account at dash.cloudflare.com):
   - Workers & Pages: pick your `*.workers.dev` subdomain. The editor will be
     at `https://ashads-books-editor.<subdomain>.workers.dev`.
   - Copy the **Account ID** (Workers & Pages overview, right side).
   - My Profile → API Tokens → Create Token → template **Edit Cloudflare
     Workers** → only your account → Create. Copy the token.
2. **GitHub App** (signed in as Ashaduzz, who owns the repository):
   Settings → Developer settings → GitHub Apps → New GitHub App.
   - Name: anything, for example "Ashad's Books editor".
   - Homepage URL: `https://ashadsbooks.site`.
   - Callback URL: `https://ashads-books-editor.<subdomain>.workers.dev/callback`.
   - Leave "Expire user authorization tokens" on; leave "Request user
     authorization during installation" off.
   - Webhook: untick **Active**.
   - Repository permissions: **Contents: Read and write** (Metadata: read is
     added automatically). Nothing else.
   - Where can this GitHub App be installed: **Only on this account**.
   - Create it. Note the **App ID** and **Client ID**. Generate a **client
     secret** and a **private key** (a `.pem` file downloads).
   - Install App → Only select repositories → `reading-challenge-tracker`.
3. **Repository settings** → Secrets and variables → Actions:
   - Secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`,
     `EDITOR_APP_CLIENT_SECRET`, `EDITOR_APP_PRIVATE_KEY` (the whole `.pem`
     file, including the BEGIN and END lines).
   - Variables: `EDITOR_APP_ID`, `EDITOR_APP_CLIENT_ID`.
4. Actions → **Deploy the site editor** → Run workflow. Then open the
   editor's address and sign in.

To let another GitHub account sign in, add its numeric id (from
`https://api.github.com/users/<name>`) to `ALLOWED_GITHUB_IDS`.

## Working on it

```bash
node scripts/build-editor.mjs     # editor/ -> worker/public/
npm test                          # includes scripts/editor-worker.test.mjs
```

`npx wrangler dev` in `worker/` runs it locally (it talks to the real GitHub
API, so it needs the same settings in `worker/.dev.vars`, which is ignored).
