// Builds the static site into dist/.
//
//   1. Reads books.json (plus chosen covers from covers.json and the owner
//      editor's choices from site-settings.json), checks every field and
//      writes the clean result to dist/data.json.
//   2. Downloads each cover once and serves it from this site, so visitors'
//      browsers never contact another server. Covers are cached in
//      .cache/covers between builds.
//      Series from series.json are added to the books they list.
//   3. Copies site/ (HTML, CSS, JS, fonts) into dist/.
//
// Usage: node scripts/build.mjs        (from the repository root)
// Environment:
//   SITE_BASE    path the site is served from, default "/"
//   OFFLINE=1    skip cover downloads that are not cached yet

import { createHash } from "node:crypto";
import { cp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { applyCoverOverrides, loadCoverOverrides } from "./cover-overrides.mjs";
import { imageInfo } from "./image-info.mjs";
import { applySettings, bakeIntoHtml, loadSettings, siteBlock } from "./apply-settings.mjs";
import { normalizeLibrary, normalizeUpNext } from "./site-data.mjs";
import { applySeries, loadSeries } from "./series.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const cacheDir = path.join(root, ".cache", "covers");
const MAX_COVER_BYTES = 4 * 1024 * 1024;
const TIMEOUT_MS = 20000;
const CONCURRENCY = 6;

export { imageInfo };

async function download(url) {
  const fetchUrl = new URL(url);
  if (fetchUrl.hostname === "covers.openlibrary.org")
    fetchUrl.searchParams.set("default", "false");
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const res = await fetch(fetchUrl, {
        redirect: "follow",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { "User-Agent": "ReadingSite/2.0 (static site build)" },
      });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const declared = Number(res.headers.get("content-length"));
      if (declared > MAX_COVER_BYTES) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > MAX_COVER_BYTES) return null;
      return buf;
    } catch (err) {
      if (attempt === 3) {
        console.warn(`  cover download failed (${err.message}): ${url}`);
        return null;
      }
      await new Promise((r) => setTimeout(r, 800 * attempt));
    }
  }
  return null;
}

async function exists(file) {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

// Gives the book a local cover, or none. Never lets a non-image through.
async function localCover(book, offline) {
  const source = book.coverSource;
  const file = book.coverFile;
  delete book.coverSource;
  delete book.coverFile;
  if (!source && !file) return "none";
  let buf = null;
  let from = "cache";
  let key;
  if (file) {
    // Saved in the repository by the BookOrbit sync.
    key = createHash("sha256").update(file).digest("hex").slice(0, 16);
    from = "repo";
    try {
      buf = await readFile(path.join(root, file));
    } catch {
      buf = null;
    }
  } else {
    key = createHash("sha256").update(source).digest("hex").slice(0, 16);
    const cached = path.join(cacheDir, key);
    if (await exists(cached)) buf = await readFile(cached);
    else if (!offline) {
      buf = await download(source);
      from = "download";
      if (buf) await writeFile(cached, buf);
    }
  }
  if (!buf) return "missing";
  const info = imageInfo(buf);
  // Tiny images are "no cover" placeholders.
  if (!info || info.width < 40 || info.height < 40) return "rejected";
  const name = `${key}.${info.type}`;
  await writeFile(path.join(dist, "covers", name), buf);
  book.cover = `covers/${name}`;
  book.coverRatio = Math.round((info.width / info.height) * 1000) / 1000;
  return from;
}

async function main() {
  const offline = process.env.OFFLINE === "1";
  let base = process.env.SITE_BASE || "/";
  if (!base.endsWith("/")) base += "/";
  if (!/^\/[A-Za-z0-9._~/-]*$/.test(base)) throw new Error(`SITE_BASE "${base}" is not a plain path.`);

  const raw = JSON.parse(await readFile(path.join(root, "books.json"), "utf8"));
  const { settings, warnings: settingWarnings } = await loadSettings(root);
  const covers = await loadCoverOverrides(root);
  const merged = applySettings(raw, settings, {
    applyCovers: (list) => applyCoverOverrides(list, covers),
  });
  const { books, goals, warnings } = normalizeLibrary({ ...raw, books: merged.books, goals: merged.goals });
  const { upNext, warnings: upNextWarnings } = normalizeUpNext(merged.upNext, settings.up_next_count);
  const series = await loadSeries(root);
  applySeries(books, series);
  applySeries(upNext, series);
  for (const w of [...settingWarnings, ...merged.warnings, ...warnings, ...upNextWarnings]) console.warn(`warning: ${w}`);

  await rm(dist, { recursive: true, force: true });
  await mkdir(path.join(dist, "covers"), { recursive: true });
  await mkdir(cacheDir, { recursive: true });
  await cp(path.join(root, "site"), dist, { recursive: true });

  const tally = {};
  const queue = [...books, ...upNext];
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (queue.length) {
        const book = queue.shift();
        const result = await localCover(book, offline);
        tally[result] = (tally[result] || 0) + 1;
      }
    })
  );

  const name = typeof raw.name === "string" ? raw.name.slice(0, 80) : "";
  const data = { name, generatedAt: new Date().toISOString(), site: siteBlock(settings), goals, books, upNext };
  await writeFile(path.join(dist, "data.json"), `${JSON.stringify(data)}\n`);
  for (const page of ["index.html", "404.html"]) {
    const file = path.join(dist, page);
    await writeFile(file, bakeIntoHtml(await readFile(file, "utf8"), settings));
  }

  // Old links (from the previous site) land on the home page.
  const notFound = (await readFile(path.join(dist, "404.html"), "utf8")).replaceAll("__BASE__", base);
  await writeFile(path.join(dist, "404.html"), notFound);

  console.log(
    `Built dist/ with ${books.length} books and ${upNext.length} up next. Covers: ${Object.entries(tally)
      .map(([k, v]) => `${v} ${k}`)
      .join(", ")}.`
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err.stack || err.message || err);
    process.exit(1);
  });
}
