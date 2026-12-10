// One native input shared by text answers and desktop choice numbers.
// Only the cursor is decorative; selection, IME and editing remain native.
export function createConsoleInput(parent, { id = "", errorId = "" } = {}) {
  const line = document.createElement("div"); line.className = "command-line";
  const prompt = document.createElement("span"); prompt.className = "console-prompt"; prompt.textContent = ">"; prompt.setAttribute("aria-hidden", "true");
  const surface = document.createElement("span"); surface.className = "command-field";
  const input = document.createElement("input"); input.id = id; input.type = "text"; input.autocomplete = "off"; input.spellcheck = false;
  input.setAttribute("aria-describedby", errorId);
  const measure = document.createElement("span"); measure.className = "cursor-measure"; measure.setAttribute("aria-hidden", "true");
  const cursor = document.createElement("span"); cursor.className = "block-cursor"; cursor.setAttribute("aria-hidden", "true");
  surface.append(input, measure, cursor); line.append(prompt, surface); parent.append(line);
  let composing = false;
  function update() {
    const start = input.selectionStart ?? input.value.length, end = input.selectionEnd ?? start;
    measure.textContent = input.value.slice(0, start);
    const left = (measure.offsetWidth || 0) - (input.scrollLeft || 0);
    cursor.style.left = `${left}px`;
    cursor.hidden = composing || start !== end || left < 0 || (input.clientWidth > 0 && left >= input.clientWidth);
    surface.dataset.focused = String(document.activeElement === input && !input.disabled);
    surface.dataset.composing = String(composing);
  }
  for (const name of ["input", "keyup", "pointerup", "select", "scroll", "focus", "blur"]) input.addEventListener(name, update);
  input.addEventListener("compositionstart", () => { composing = true; update(); });
  input.addEventListener("compositionend", () => { composing = false; update(); });
  const selectionChanged = () => { if (document.activeElement === input) update(); };
  document.addEventListener?.("selectionchange", selectionChanged);
  return { input, update, isComposing: () => composing,
    dispose() { document.removeEventListener?.("selectionchange", selectionChanged); } };
}
