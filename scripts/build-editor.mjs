// Builds the owner editor into worker/public, which the sign-in worker
// (worker/) serves. The editor reuses the site's DOM helper and the same
// settings checks as the build, copied in as plain browser modules.
//
// Usage: node scripts/build-editor.mjs   (from the repository root)

import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "worker", "public");

export async function buildEditor() {
  await rm(out, { recursive: true, force: true });
  await mkdir(path.join(out, "lib"), { recursive: true });
  for (const file of ["index.html", "editor.css", "editor.js", "backend.js"])
    await cp(path.join(root, "editor", file), path.join(out, file));
  await cp(path.join(root, "site", "js", "dom.js"), path.join(out, "dom.js"));
  await cp(path.join(root, "site", "favicon.svg"), path.join(out, "favicon.svg"));
  // The site's fonts, so the editor looks like the site.
  await mkdir(path.join(out, "fonts"), { recursive: true });
  for (const file of ["archivo-latin-wdth-normal.woff2", "archivo-latin-ext-wdth-normal.woff2", "OFL-Archivo.txt", "literata-latin-opsz-normal.woff2", "OFL.txt"])
    await cp(path.join(root, "site", "fonts", file), path.join(out, "fonts", file));
  await writeFile(path.join(out, "robots.txt"), "User-agent: *\nDisallow: /\n");
  // Served as .js so every host sends them with a JavaScript content type.
  const settings = (await readFile(path.join(root, "scripts", "site-settings.mjs"), "utf8")).replace(
    'from "./site-data.mjs"',
    'from "./site-data.js"'
  );
  if (!settings.includes('from "./site-data.js"')) throw new Error("site-settings.mjs no longer imports ./site-data.mjs");
  await writeFile(path.join(out, "lib", "site-settings.js"), settings);
  await cp(path.join(root, "scripts", "site-data.mjs"), path.join(out, "lib", "site-data.js"));
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  buildEditor()
    .then((dir) => console.log(`Built the editor into ${path.relative(root, dir)}/`))
    .catch((err) => {
      console.error(err.stack || err.message || err);
      process.exit(1);
    });
}
