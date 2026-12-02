> AI Disclosure: This app was heavily vibe coded with Claude Code over a weekend to see what Claude was all about.

# Reading Challenge Tracker (Node.js + React)

A self-hosted reading tracker with a Node.js/Express API, SQLite storage, and a React frontend.

## Features

- Year-based reading dashboard per user
- Sections for Finished, Currently Reading, and Want to Read
- Multi-user support with admin panel
- Public shareable profile pages (`/u/:username`)
- Reading goal + pace tracking
- Cover lookup from Google Books and Open Library
- Book stats (all-time totals, top authors, top genres)
- Drag-and-drop reordering of the Want to Read list
- SQLite persistence (`data/books.db`)

## Tech Stack

- Backend: Node.js, Express, better-sqlite3, express-session, bcryptjs
- Frontend: React + Vite
- Database: SQLite

## Requirements

- Node.js 20+
- npm 10+

## Quick Start

1. Install dependencies:

```bash
npm install
```

2. Configure environment:

```bash
cp .env.example .env
# edit .env with your values
```

3. Start development mode (API + React dev server):

```bash
npm run dev
```

4. Open:

```text
http://localhost:5173
```

The API runs on `http://localhost:8000` in dev.

## First Login

On first startup the server seeds an admin account from your `.env` values:

- **Username**: value of `USERNAME`
- **Password**: value of `APP_PASSWORD`

Log in at the root URL (`/`). After the initial seed those env vars are no longer used for authentication — passwords are stored as bcrypt hashes in the database.

## User Management

Admins can manage users at `/admin`:

- **Add users** — set a username, password, and optional admin flag
- **Reset passwords** — set a new password for any user
- **Delete users** — removes the user and all their books

Each user has a completely isolated reading list, goals, and stats.

## Public Profiles

Every user has a public, read-only profile at:

```
/u/:username
/u/:username/year/:year
```

Private books are hidden from public views. Copy your public link from the user menu (share icon) in the header.

## Free hosting on GitHub Pages (read-only)

The app can also be published as a free, read-only bookshelf on GitHub Pages, with no server or database.
In this mode the reading list comes from `books.json` at the root of the repository, and there is no login
or admin page. Visitors see the same year pages, stats, goal progress, and covers.

**Turn it on (once):** in the repository on GitHub, go to **Settings → Pages** and set **Source** to
**GitHub Actions**. The workflow in `.github/workflows/pages.yml` then publishes the site on every push to `main`.
To use your own domain, enter it under **Settings → Pages → Custom domain**, then re-run the workflow
from the **Actions** tab so links use the new address.

**Add or change books:** edit `books.json` on GitHub (pencil icon) and commit. The site updates in about a minute.

```json
{
  "owner": "joy",
  "name": "Joy",
  "goals": { "2026": 12 },
  "books": [
    { "title": "The Hobbit", "author": "J.R.R. Tolkien", "status": "read",
      "date_finished": "2026-11-20", "rating": 5, "genre": ["Fantasy"] },
    { "title": "The Alchemist", "author": "Paulo Coelho", "status": "reading", "date_started": "2026-11-25" },
    { "title": "Project Hail Mary", "author": "Andy Weir", "status": "want" }
  ]
}
```

| Field | Meaning |
| --- | --- |
| `owner` | Name used in the page address, e.g. `/u/joy/year/2026` |
| `name` | Shown in the header as "Joy's Reading Challenge" |
| `goals` | Yearly goal, by year |
| `status` | `read` (default), `reading`, or `want` |
| `date_finished`, `date_started` | `YYYY-MM-DD`; also decide which year a book is listed under (or set `year`) |
| `rating` | 0.5 to 5 |
| `genre`, `page_count`, `notes`, `cover_url`, `has_audiobook`, `private` | Optional. `private: true` hides a book |

A cover is looked up automatically at build time for any book without `cover_url`.
To preview locally: `npm run build:static`, then serve `client/dist`.

### Sync from BookOrbit (optional)

`.github/workflows/bookorbit-sync.yml` checks a [BookOrbit](https://www.dsebastien.net/bookorbit/) library every hour
and adds books to `books.json`, then republishes the site:

- Books marked **read** in BookOrbit are added as read, with BookOrbit's start and finish dates and your rating.
- Books marked **reading** or **rereading** are added as currently reading, with no rating or progress.
- Nothing else is copied. A book you rated but haven't marked read stays off the site.
- Books you added by hand are not changed, except that a currently reading book that BookOrbit says is now
  read moves to read.
- Books the sync added (`"source": "bookorbit"`) keep following BookOrbit's status, dates and rating, so fixing a
  date in BookOrbit fixes it on the site. A currently reading one is removed if BookOrbit stops listing it as reading.

**Turn it on (once):**

1. In BookOrbit, as an admin, allow API keys in the server settings, then create a personal API key under
   **Settings → API keys**.
2. On GitHub, go to **Settings → Secrets and variables → Actions → New repository secret**, name it
   `BOOKORBIT_API_KEY`, and paste the key.
3. Optional: if your library isn't at `https://books.ashadsbooks.site`, add a repository variable
   `BOOKORBIT_URL` with its address.

To sync right away, open **Actions → Sync books from BookOrbit → Run workflow**. Tick "Only show what would change"
for a dry run that prints the books it would add without saving anything.
To run it locally: `BOOKORBIT_API_KEY=... node scripts/bookorbit-sync.mjs --dry-run`.

## Production

1. Build frontend:

```bash
npm run build
```

2. Start server:

```bash
npm run start
```

You can use a process manager like **PM2**, a native **systemd** service, or **Docker** to keep the app running in the background.

**Option A: Docker**

Requires [Docker](https://docs.docker.com/get-docker/) with the Compose plugin.

```bash
docker compose up --build -d
```

To redeploy after pulling changes:

```bash
docker compose up --build -d
```

The `--build` flag rebuilds the image (including the frontend build step) and restarts the container. The database is persisted via a bind mount to `./data/books.db` on the host.

**Option B: Using PM2**

```bash
# Install PM2 globally
npm install pm2 -g

# Start the app with PM2 (uses ecosystem.config.js)
pm2 start

# Save the PM2 config
pm2 save

# Set PM2 to start on system reboot
pm2 startup
```

**Option C: Using systemd**

Create a service file:

```bash
sudo nano /etc/systemd/system/reading-challenge.service
```

Add the following (adjust `User` and paths to match your setup):

```ini
[Unit]
Description=Reading Challenge App
After=network.target

[Service]
User=pi
WorkingDirectory=/home/user/reading-challenge
ExecStart=/usr/bin/node /home/user/reading-challenge/server/index.js
Environment=NODE_ENV=production
Restart=always

[Install]
WantedBy=multi-user.target
```

Enable and start the service:

```bash
sudo systemctl enable reading-challenge
sudo systemctl start reading-challenge
```

3. **Set up a reverse proxy (optional)**

To access your app over HTTPS with a domain name:

1. Point a domain or subdomain (e.g. `books.yourdomain.com`) to your server's IP.
2. If hosting at home, set up port forwarding on your router for ports 80 and 443.
3. Use a reverse proxy such as [Nginx Proxy Manager](https://nginxproxymanager.com/) or Cloudflare Tunnels.
4. Point incoming traffic for your domain to `http://<your-server-ip>:8000`.

In production, Express serves the built React app from `client/dist`.

## Environment Variables

| Variable               | Description                                       | Required        |
| ---------------------- | ------------------------------------------------- | --------------- |
| `SECRET_KEY`           | Session cookie signing key                        | Yes             |
| `APP_PASSWORD`         | Initial admin password (first-run seed only)      | Yes (first run) |
| `USERNAME`             | Initial admin username (first-run seed only)      | Yes (first run) |
| `GOOGLE_BOOKS_API_KEY` | Google Books API key for cover lookup             | No              |
| `PORT`                 | Backend port (default `8000`)                     | No              |
| `CLIENT_ORIGIN`        | Dev CORS origin (default `http://localhost:5173`) | No              |

`APP_PASSWORD` and `USERNAME` are only used to seed the first admin account. Once the `users` table is populated they have no effect.

## Data Backup

All reading data is in `data/books.db`:

```bash
cp data/books.db books-backup-$(date +%Y%m%d).db
```
