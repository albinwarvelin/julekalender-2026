import { readFile } from "node:fs/promises";
import { validateStory } from "../public/js/validation.js";

const filename = process.argv[2];
try {
  const story = JSON.parse(await readFile(filename ?? new URL("../public/story/demo.json", import.meta.url), "utf8"));
  const result = validateStory(story);
  for (const item of result.errors) console.error(`FEIL [${item.code}] ${item.path}: ${item.message}`);
  for (const item of result.warnings) console.warn(`VARSEL [${item.code}] ${item.path}: ${item.message}`);
  if (!result.valid) {
    process.exitCode = 1;
  } else {
    console.log(`Historien er gyldig: ${story.title} (${story.nodes.length} blokker, ${result.warnings.length} varsler).`);
  }
} catch (error) {
  console.error(`Kunne ikke lese eller validere historien: ${error.message}`);
  process.exitCode = 1;
}
