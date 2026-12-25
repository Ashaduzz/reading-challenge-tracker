// Looks a book up in Apple's public book search (no key needed). Used by the
// BookOrbit sync, after BookOrbit and Open Library, for a synopsis or genre
// nothing else had. Returns { synopsis, genres }, either of which may be
// empty, or null when no result is the same book. Never throws.

import { closeBook } from "./bookorbit-sync.mjs";
import { cleanSynopsis } from "./synopsis.mjs";

const SEARCH = "https://itunes.apple.com/search";
const TIMEOUT_MS = 15000;
// Shorter than this is usually a publisher's one-line stub.
const GOOD_LENGTH = 200;

export async function lookupApple({ title, author } = {}, fetchImpl = fetch) {
  if (!title) return null;
  const known = author && author !== "Unknown" ? author : "";
  const query = new URLSearchParams({
    term: `${title} ${known}`.trim(),
    media: "ebook",
    entity: "ebook",
    country: "US",
    limit: "10",
  });
  let results;
  try {
    const res = await fetchImpl(`${SEARCH}?${query}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return null;
    results = (await res.json()).results;
  } catch {
    return null;
  }
  // Other editions, other languages and the author's other books come along.
  const same = (Array.isArray(results) ? results : []).filter(
    (r) => r?.trackName && r.artistName && closeBook({ title: r.trackName, author: r.artistName }, { title, author: known })
  );
  if (!same.length) return null;
  const texts = same.map((r) => cleanSynopsis(r.description)).filter(Boolean);
  const synopsis =
    texts.find((t) => t.length >= GOOD_LENGTH) || texts.sort((a, b) => b.length - a.length)[0] || null;
  return { synopsis, genres: same.flatMap((r) => (Array.isArray(r.genres) ? r.genres : [])) };
}
