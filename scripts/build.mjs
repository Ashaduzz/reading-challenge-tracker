// Builds the static site into dist/.
//
//   1. Reads books.json (plus chosen covers from covers.json), checks every
//      field and writes the clean result to dist/data.json.
//   2. Downloads each cover once and serves it from this site, so visitors'
//      browsers never contact another server. Covers are cached in
//      .cache/covers between builds.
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
import { hiddenList, isHidden } from "./bookorbit-sync.mjs";
import { normalizeLibrary } from "./site-data.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const cacheDir = path.join(root, ".cache", "covers");
const MAX_COVER_BYTES = 4 * 1024 * 1024;
const TIMEOUT_MS = 20000;
const CONCURRENCY = 6;

// Reads width and height from a JPEG, PNG or WebP header; null otherwise.
export function imageInfo(buf) {
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) {
    return { type: "png", width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  if (buf.length > 30 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
    const chunk = buf.toString("ascii", 12, 16);
    if (chunk === "VP8X")
      return { type: "webp", width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
    if (chunk === "VP8 ")
      return { type: "webp", width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    if (chunk === "VP8L") {
      const bits = buf.readUInt32LE(21);
      return { type: "webp", width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
    }
    return null;
  }
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) {
        i += 1;
        continue;
      }
      const marker = buf[i + 1];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2;
        continue;
      }
      const len = buf.readUInt16BE(i + 2);
      const isSof = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
      if (isSof)
        return { type: "jpg", width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
      i += 2 + len;
    }
  }
  return null;
}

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
  delete book.coverSource;
  if (!source) return "none";
  const key = createHash("sha256").update(source).digest("hex").slice(0, 16);
  const cached = path.join(cacheDir, key);
  let buf = null;
  let from = "cache";
  if (await exists(cached)) buf = await readFile(cached);
  else if (!offline) {
    buf = await download(source);
    from = "download";
    if (buf) await writeFile(cached, buf);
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
  if (Array.isArray(raw.books)) {
    const hidden = hiddenList(raw);
    raw.books = raw.books.filter((b) => !b || !isHidden(b, hidden));
    applyCoverOverrides(raw.books, await loadCoverOverrides(root));
  }
  const { books, goals, warnings } = normalizeLibrary(raw);
  for (const w of warnings) console.warn(`warning: ${w}`);

  await rm(dist, { recursive: true, force: true });
  await mkdir(path.join(dist, "covers"), { recursive: true });
  await mkdir(cacheDir, { recursive: true });
  await cp(path.join(root, "site"), dist, { recursive: true });

  const tally = {};
  const queue = [...books];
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
  const data = { name, generatedAt: new Date().toISOString(), goals, books };
  await writeFile(path.join(dist, "data.json"), `${JSON.stringify(data)}\n`);

  // Old links (from the previous site) land on the home page.
  const notFound = (await readFile(path.join(dist, "404.html"), "utf8")).replaceAll("__BASE__", base);
  await writeFile(path.join(dist, "404.html"), notFound);

  console.log(
    `Built dist/ with ${books.length} books. Covers: ${Object.entries(tally)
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
