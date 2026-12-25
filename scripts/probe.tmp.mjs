import { fetchDetails, fetchAllBooks } from "./bookorbit-sync.mjs";
import { readFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
const base = process.env.BOOKORBIT_URL, key = process.env.BOOKORBIT_API_KEY;
const raw = JSON.parse(await readFile("books.json", "utf8"));
const all = [...raw.books, ...raw.up_next];
const d = await fetchDetails(base, key, all.map((b) => b.bookorbit_id));
const out = [];
const get = async (u) => { for (let i = 0; i < 2; i++) try { const r = await fetch(u, { headers: { "User-Agent": "ReadingSite/2.0 (personal static site)" }, signal: AbortSignal.timeout(15000) }); return r.ok ? await r.json() : { err: r.status }; } catch (e) { var err = String(e); } return { err }; };
const q = all.map((b) => b);
await Promise.all(Array.from({ length: 4 }, async () => { while (q.length) {
  const b = q.shift(), x = d.get(b.bookorbit_id);
  const o = { title: b.title, author: b.author, id: b.bookorbit_id, desc: x?.description, lang: x?.language, series: x?.seriesName, n: x?.seriesIndex, memberships: x?.seriesMemberships };
  if (!x || /^Ariel$/.test(b.title)) {
    o.ol = await get(`https://openlibrary.org/search.json?${new URLSearchParams({ title: b.title, author: b.author, lang: "en", limit: 5, fields: "key,title,author_name,description,series_name,series_position,number_of_pages_median" })}`);
    const a = await get(`https://itunes.apple.com/search?${new URLSearchParams({ term: `${b.title} ${b.author}`, entity: "ebook", limit: 5, country: "US" })}`);
    o.apple = (a.results || [a]).map((r) => ({ trackName: r.trackName, artistName: r.artistName, description: r.description, genres: r.genres, trackId: r.trackId, err: r.err }));
  }
  out.push(o);
} }));
const s = gzipSync(JSON.stringify(out)).toString("base64");
for (let i = 0; i < s.length; i += 4000) console.log("DUMP:" + s.slice(i, i + 4000));
