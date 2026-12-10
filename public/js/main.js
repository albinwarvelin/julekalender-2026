import { createGame } from "./engine.js";
import { createPlayer } from "./player.js";
import { readPlayerPreview } from "./preview.js";

const previewId = new URLSearchParams(globalThis.location?.search ?? "").get("preview");
let story, seed;
const player = createPlayer(document.getElementById("terminal"), {
  createGame: () => createGame(story, { seed }),
  onClose: previewId ? () => window.close() : undefined,
});
try {
  if (previewId) ({ story, seed } = readPlayerPreview(localStorage, previewId));
  else {
    const response = await fetch(new URL("../story/demo.json", import.meta.url));
    if (!response.ok) throw new Error("Historiefilen kunne ikke lastes.");
    story = await response.json();
  }
  player.start();
} catch (error) {
  player.showError(previewId ? `Kunne ikke starte testspillet. ${error.message}` : "Kunne ikke starte spillet. Prøv å laste siden på nytt.");
  console.error(error);
}
