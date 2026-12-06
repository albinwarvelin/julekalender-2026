import { readFile, mkdir, writeFile } from "node:fs/promises";
import Ajv2020 from "ajv/dist/2020.js";
import standaloneCode from "ajv/dist/standalone/index.js";

const schema = JSON.parse(await readFile(new URL("../schemas/story.schema.json", import.meta.url), "utf8"));
// Hver blokk har en obligatorisk, unik type. Velg riktig oneOf-gren direkte
// for å unngå villedende feil fra de andre typene. Historieformatet er uendret.
schema.properties.nodes.items.type = "object";
schema.properties.nodes.items.discriminator = { propertyName: "type" };
const ajv = new Ajv2020({
  allErrors: true,
  discriminator: true,
  inlineRefs: false,
  code: { source: true, esm: true, lines: true },
});
const validate = ajv.compile(schema);
const code = standaloneCode(ajv, validate);
if (/\brequire\s*\(|\bfrom\s+["']|\bimport\s*\(/.test(code)) {
  throw new Error("Validatoren må være selvstendig og kunne kjøres direkte i nettleseren.");
}
const directory = new URL("../public/js/generated/", import.meta.url);
await mkdir(directory, { recursive: true });
await writeFile(new URL("story-schema.js", directory),
  "// Generert fra schemas/story.schema.json. Kjør npm run build:validator for å oppdatere.\n" + code + "\n");
console.log("JSON-schemaets nettleservalidator er oppdatert.");
