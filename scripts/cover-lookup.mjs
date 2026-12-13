// Looks up a cover for a book on Open Library. Used by the BookOrbit sync
// for books it adds that have no cover yet. Returns
// { url, page_count } or null. Never throws.

const SEARCH = "https://openlibrary.org/search.json";
const HEADERS = { "User-Agent": "ReadingSite/2.0 (personal static site)" };
const TIMEOUT_MS = 15000;

export async function findCover(book, fetchImpl = fetch) {
  if (!book?.title) return null;
  const params = new URLSearchParams({
    title: String(book.title),
    author: String(book.author || ""),
    limit: "5",
    fields: "cover_i,number_of_pages_median",
  });
  try {
    const res = await fetchImpl(`${SEARCH}?${params}`, {
      headers: HEADERS,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const data = await res.json();
    for (const doc of data.docs || []) {
      const id = Number(doc.cover_i);
      if (!Number.isInteger(id) || id <= 0) continue;
      const pages = Number(doc.number_of_pages_median);
      return {
        url: `https://covers.openlibrary.org/b/id/${id}-L.jpg`,
        page_count: Number.isInteger(pages) && pages > 0 ? pages : null,
      };
    }
  } catch {
    // Network trouble just means no cover this run.
  }
  return null;
}
