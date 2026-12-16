// TEMPORARY: prints the shape of BookOrbit's API answers (field names, types
// and counts only, never text values) so the sync can be extended safely.
import { fetchAllBooks, toSiteBook } from "./bookorbit-sync.mjs";

const apiKey = (process.env.BOOKORBIT_API_KEY || "").trim();
const baseUrl = (process.env.BOOKORBIT_URL || "https://books.ashadsbooks.site").replace(/\/+$/, "");
const headers = { Accept: "application/json", "X-Api-Key": apiKey };

function shape(value, depth = 0) {
  if (value === null) return "null";
  if (Array.isArray(value)) return value.length ? `[${shape(value[0], depth + 1)}] x${value.length}` : "[]";
  if (typeof value === "object") {
    if (depth > 3) return "{…}";
    return `{ ${Object.entries(value).map(([k, v]) => `${k}: ${shape(v, depth + 1)}`).join(", ")} }`;
  }
  if (typeof value === "string") return `str(${value.length})`;
  return typeof value === "boolean" ? `bool(${value})` : typeof value;
}

const pick = (obj, key) => {
  if (!obj || typeof obj !== "object") return undefined;
  if (key in obj) return obj[key];
  for (const v of Object.values(obj)) {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const found = pick(v, key);
      if (found !== undefined) return found;
    }
  }
  return undefined;
};

const items = await fetchAllBooks(baseUrl, apiKey);
const today = new Date().toISOString().slice(0, 10);
const onSite = items.filter((i) => toSiteBook(i, { today }));
console.log(`items ${items.length}, read/reading ${onSite.length}`);
console.log("QUERY ITEM SHAPE:", shape(onSite[0]));
const counts = {};
const bump = (k) => (counts[k] = (counts[k] || 0) + 1);
let shown = 0;
for (const item of onSite) {
  const res = await fetch(`${baseUrl}/api/v1/books/${item.id}`, { headers });
  if (!res.ok) { bump(`detail HTTP ${res.status}`); continue; }
  const detail = await res.json();
  if (shown < 2) { console.log("DETAIL SHAPE:", shape(detail)); shown += 1; }
  for (const key of ["goodreadsId", "isbn13", "isbn10", "hardcoverId", "openLibraryId", "googleBooksId", "amazonId", "personalNote", "personalRating", "coverSource", "hasCover", "coverVersion"]) {
    const v = pick(detail, key);
    if (v !== undefined && v !== null && v !== "") bump(`detail.${key}`);
  }
  const cs = pick(detail, "coverSource");
  if (typeof cs === "string") bump(`coverSource=${cs}`);
  const note = await fetch(`${baseUrl}/api/v1/books/${item.id}/personal-note`, { headers });
  if (!note.ok) bump(`note HTTP ${note.status}`);
  else {
    const body = await note.json();
    if (shown < 3) { console.log("NOTE SHAPE:", shape(body)); shown += 1; }
    if (String(body?.personalNote || "").trim()) bump("personalNote non-empty");
  }
}
const hist = await fetch(`${baseUrl}/api/v1/reading-history?outcomes=completed&limit=2`, { headers });
console.log("HISTORY", hist.status, hist.ok ? shape(await hist.json()) : "");
console.log("COUNTS", JSON.stringify(counts, null, 1));
