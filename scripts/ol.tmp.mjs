import { lookupBook, lookupSynopsis } from "./cover-lookup.mjs";
for (const [title, author] of [["Arcanum Unbounded", "Brandon Sanderson"], ["Ariel", "Sylvia Plath"], ["Legion: The Many Lives of Stephen Leeds", "Brandon Sanderson"]])
  console.log("HIT", title, JSON.stringify(await lookupBook({ title, author })), (await lookupSynopsis({ title, author }))?.slice(0, 150));
