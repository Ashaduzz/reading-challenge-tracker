import { lookupBook } from "./cover-lookup.mjs";
for (const t of [["Arcanum Unbounded", "Brandon Sanderson"], ["Ariel", "Sylvia Plath"], ["Elantris", "Brandon Sanderson"]]) {
  const spy = async (u, o) => { const s = Date.now(); try { const r = await fetch(u, o); const x = await r.clone().text(); console.log("OL", r.status, Date.now() - s, "ms", x.length, x.slice(0, 700).replace(/\s+/g, " ")); return r; } catch (e) { console.log("OL ERR", Date.now() - s, e.name, e.message, e.cause?.code); throw e; } };
  const h = await lookupBook({ title: t[0], author: t[1] }, spy); console.log("HIT", t[0], JSON.stringify(h)?.slice(0, 300));
}
