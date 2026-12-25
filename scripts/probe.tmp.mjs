import { fetchDetails, fetchAllBooks } from "./bookorbit-sync.mjs";
import { readFile } from "node:fs/promises";
const base = process.env.BOOKORBIT_URL, key = process.env.BOOKORBIT_API_KEY;
const raw = JSON.parse(await readFile("books.json", "utf8"));
const all = [...raw.books, ...raw.up_next];
const items = await fetchAllBooks(base, key);
console.log("LIST KEYS", Object.keys(items[0]).join());
const d = await fetchDetails(base, key, all.map((b) => b.bookorbit_id));
const first = [...d.values()][0];
console.log("DETAIL KEYS", Object.keys(first).join());
console.log("SERIES RAW", JSON.stringify(Object.fromEntries(Object.entries(first).filter(([k]) => /series|desc|lang|publi|subtitle/i.test(k)))).slice(0, 900));
console.log("HTML", [...d.values()].filter((x) => /<[a-z]/i.test(x.description || "")).length, "ENT", [...d.values()].filter((x) => /&[a-z#0-9]+;/i.test(x.description || "")).length);
for (const b of all) {
  const x = d.get(b.bookorbit_id);
  console.log([b.title, b.bookorbit_id ?? "-", "len", (x?.description || "").length, "pages", x?.pageCount ?? "-", "series", x?.seriesName ?? JSON.stringify(x?.series) ?? "-", x?.seriesIndex ?? "", "prov", JSON.stringify(x?.providerIds ?? null), "::", (x?.description || "").slice(0, 90).replace(/\s+/g, " ")].join(" | "));
}
for (const f of ["series_name,series_key,series_position", "description"]) {
  const r = await fetch(`https://openlibrary.org/search.json?${new URLSearchParams({ title: "Skyward", author: "Brandon Sanderson", limit: 2, fields: "key,title," + f })}`);
  console.log("OL", r.status, (await r.text()).slice(0, 700));
}
for (const u of ["https://openlibrary.org/works/OL19356256W.json", "https://www.googleapis.com/books/v1/volumes?q=intitle:elantris+inauthor:sanderson&maxResults=1", "https://itunes.apple.com/search?term=elantris+brandon+sanderson&entity=ebook&limit=1"]) {
  const r = await fetch(u); console.log("SRC", u, r.status, (await r.text()).slice(0, 500));
}
