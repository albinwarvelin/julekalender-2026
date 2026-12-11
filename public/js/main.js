import { createGame } from "./engine.js";
import { createPlayer } from "./player.js";
import { readPlayerPreview } from "./preview.js";
import { createLeaderboardService } from "./leaderboard.js";

const previewId = new URLSearchParams(globalThis.location?.search ?? "").get("preview");
let story, seed;
const leaderboard = previewId ? null : createLeaderboardService();
async function loadPublishedStory() {
  const response = await fetch(new URL("../story/demo.json", import.meta.url));
  if (!response.ok) throw new Error("Historiefilen kunne ikke lastes.");
  return response.json();
}
const player = createPlayer(document.getElementById("terminal"), {
  createGame: () => {
    if (!leaderboard || leaderboard.available === false) return createGame(story, { seed });
    return leaderboard.begin().then(async session => {
      if (session) story = session.story;
      else story ??= await loadPublishedStory();
      return createGame(story, { seed: session?.seed });
    });
  },
  leaderboard,
  onClose: previewId ? () => window.close() : undefined,
});
try {
  if (previewId) ({ story, seed } = readPlayerPreview(localStorage, previewId));
  await player.start();
} catch (error) {
  player.showError(previewId ? `Kunne ikke starte testspillet. ${error.message}` : "Kunne ikke starte spillet. Prøv å laste siden på nytt.");
  console.error(error);
}
