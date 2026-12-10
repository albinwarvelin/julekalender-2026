import test from "node:test";
import assert from "node:assert/strict";
import { formatText } from "../public/js/text.js";
import { createGame } from "../public/js/engine.js";
import { copyDemo } from "./helpers.js";

test("## markerer neste ord, bevarer mellomrom og lar tegnsetting stå utenfor", () => {
  const parts = formatText("Hei ##Marie ##Kvårme!\nMøt ##Anne-Lise, ##Øystein og ##Åse.");
  assert.equal(parts.map(part => part.text).join(""), "Hei Marie Kvårme!\nMøt Anne-Lise, Øystein og Åse.");
  assert.deepEqual(parts.filter(part => part.highlight).map(part => part.text), ["Marie", "Kvårme", "Anne-Lise", "Øystein", "Åse"]);
  assert.equal(formatText("# og ## er vanlige tegn.").map(part => part.text).join(""), "# og ## er vanlige tegn.");
  assert.equal(formatText("").map(part => part.text).join(""), "");
});

test("markerte henvisninger inkluderer hele verdien uten å tolke innholdet på nytt", () => {
  const story = copyDemo();
  story.variables = { name: { type: "text", label: "Navn" } };
  const literal = "<script>##Sara @score</script>";
  story.initialState.variables = { name: literal };
  story.nodes[0].text = "Hei ##@name! Umarkert: @name. Energi: ##@stats.energy. Hjulpet: ##@flags.helped_friend. Poeng: ##@score.";
  const game = createGame(story), view = game.getView();
  assert.deepEqual(view.textParts.filter(part => part.highlight).map(part => part.text), [literal, "55", "nei", "0"]);
  assert.equal(view.text, `Hei ${literal}! Umarkert: ${literal}. Energi: 55. Hjulpet: nei. Poeng: 0.`);
  assert.deepEqual(game.getView(), view, "Å hente formatert tekst endrer ikke tilstanden");
  view.textParts[0].text = "endret";
  assert.ok(game.getView().text.startsWith("Hei "), "Visningsdelene er isolert mellom kall");
});
