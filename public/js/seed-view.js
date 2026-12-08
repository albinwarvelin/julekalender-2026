export function renderSeed(parent, seed, buttonClass = "") {
  if (seed === null || seed === undefined) return;
  const row = document.createElement("div"); row.className = "seed-summary";
  const value = document.createElement("span"); value.textContent = `Seed: ${seed}`;
  const copy = document.createElement("button"); copy.type = "button"; copy.className = buttonClass; copy.textContent = "Kopier seed";
  const status = document.createElement("span"); status.setAttribute("role", "status");
  copy.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(String(seed)); status.textContent = "Seed kopiert."; }
    catch { status.textContent = "Kunne ikke kopiere automatisk. Marker seed og kopier den."; }
  });
  row.append(value, copy, status); parent.append(row);
}
