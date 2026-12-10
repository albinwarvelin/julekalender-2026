import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const source = new URL("../node_modules/libavoid-js/", import.meta.url);
const target = new URL("../public/editor/vendor/libavoid/", import.meta.url);
const { version } = JSON.parse(readFileSync(new URL("package.json", source), "utf8"));
if (version !== "0.5.0") throw new Error("Kontroller libavoid-versjonen før distribusjonsfilene oppdateres.");
mkdirSync(target, { recursive: true });
for (const [from, to] of [["dist/index.js", "index.js"], ["dist/index.js.map", "index.js.map"], ["dist/libavoid.wasm", "libavoid.wasm"], ["LICENSE", "LICENSE"]]) {
  copyFileSync(new URL(from, source), new URL(to, target));
}
writeFileSync(new URL("README.txt", target), `libavoid-js ${version}\nUendrede distribusjonsfiler. Lisens: LGPL-2.1-or-later, se LICENSE.\nKildekode og byggeinstruksjoner: https://github.com/Aksem/libavoid-js/tree/v${version}\nOppdater med: npm run vendor:libavoid\n`);
console.log(`Kopierte libavoid-js ${version} til public/editor/vendor/libavoid/.`);
