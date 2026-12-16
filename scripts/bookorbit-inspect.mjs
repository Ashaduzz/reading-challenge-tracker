// TEMPORARY: prints the shape of BookOrbit's API answers (field names, ids,
// sizes and counts only, never notes) so the sync can be extended safely.
import { readFile } from "node:fs/promises";
import { fetchAllBooks, toSiteBook, hiddenList, isHidden } from "./bookorbit-sync.mjs";

const apiKey = (process.env.BOOKORBIT_API_KEY || "").trim();
const baseUrl = (process.env.BOOKORBIT_URL || "https://books.ashadsbooks.site").replace(/\/+$/, "");
const headers = { Accept: "application/json", "X-Api-Key": apiKey };
const raw = JSON.parse(await readFile("books.json", "utf8"));
const hidden = hiddenList(raw);

const items = await fetchAllBooks(baseUrl, apiKey);
const today = new Date().toISOString().slice(0, 10);
const onSite = items.filter((i) => { const b = toSiteBook(i, { today }); return b && !isHidden(b, hidden); });
const counts = {};
const bump = (k) => (counts[k] = (counts[k] || 0) + 1);
const rows = [];
let probed = 0;
for (const item of onSite) {
  const res = await fetch(`${baseUrl}/api/v1/books/${item.id}`, { headers });
  if (!res.ok) { bump(`detail HTTP ${res.status}`); continue; }
  const d = await res.json();
  for (const [k, v] of Object.entries(d.providerIds || {})) if (v) bump(`providerIds.${k}`);
  for (const f of d.lockedFields || []) bump(`locked.${f}`);
  if (Object.keys(d.providerLinks || {}).length) bump("providerLinks non-empty");
  const c = d.covers?.ebook;
  rows.push(`${d.title} | gr=${d.providerIds?.goodreads || "-"} it=${d.providerIds?.itunes || "-"} ol=${d.providerIds?.openLibrary || "-"} isbn=${d.isbn13 || "-"} | cover ${d.coverSource} ${c ? `${c.width}x${c.height}` : "none"} | ratingExact=${d.ratingExact} rating=${d.rating}`);
  if (probed < 2 || d.coverSource === "custom") {
    probed += 1;
    for (const q of ["", "?size=display"]) {
      const r = await fetch(`${baseUrl}/api/v1/books/${d.id}/cover${q}`, { headers });
      const buf = Buffer.from(await r.arrayBuffer());
      console.log(`cover${q} for ${d.title}: HTTP ${r.status} ${r.headers.get("content-type")} ${buf.length} bytes`);
    }
  }
}
console.log(rows.join("\n"));
console.log("COUNTS", JSON.stringify(counts, null, 1));
