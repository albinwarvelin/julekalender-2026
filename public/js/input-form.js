// Shared by the game and editor preview; the engine checks all values again.
export function renderInputForm(parent, view, submit) {
  const form = document.createElement("form"); form.className = "story-input";
  const inputs = new Map();
  for (const field of view.fields) {
    const label = document.createElement("label"), prompt = document.createElement("span"), input = document.createElement("input");
    prompt.textContent = field.prompt; input.type = "text"; input.required = true;
    input.value = String(field.value); input.name = field.variable;
    input.setAttribute("aria-label", field.prompt);
    if (field.type === "number") input.inputMode = "decimal";
    label.append(prompt, input); form.append(label); inputs.set(field.variable, input);
  }
  const button = document.createElement("button"); button.type = "submit"; button.textContent = "Fortsett";
  form.append(button);
  form.addEventListener("submit", event => {
    event.preventDefault(); submit(Object.fromEntries([...inputs].map(([id, input]) => [id, input.value])));
  });
  form.addEventListener("keydown", event => { if (event.key === "Enter" && event.repeat) event.preventDefault(); });
  parent.append(form);
  return form;
}
