const STORAGE_KEY = "odag.editor.panels.v1";
const defaults = { left: 215, right: 440 };

export function initPanels({ workspace, left, right }) {
  let widths = { ...defaults };
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    for (const side of ["left", "right"]) if (Number.isFinite(saved?.[side])) widths[side] = saved[side];
  } catch { /* Panel preferences are optional. */ }
  let drag;
  function apply() {
    const width = workspace.clientWidth || window.innerWidth;
    if (width < 960) return;
    widths.left = Math.max(160, Math.min(widths.left, width - 280 - 256));
    widths.right = Math.max(280, Math.min(widths.right, width - widths.left - 256));
    workspace.style.setProperty("--nav-width", `${widths.left}px`);
    workspace.style.setProperty("--inspector-width", `${widths.right}px`);
    for (const [side, handle] of [["left", left], ["right", right]]) {
      handle.setAttribute("aria-valuemin", String(side === "left" ? 160 : 280));
      handle.setAttribute("aria-valuemax", String(width - widths[side === "left" ? "right" : "left"] - 256));
      handle.setAttribute("aria-valuenow", String(Math.round(widths[side])));
      handle.setAttribute("aria-valuetext", `${Math.round(widths[side])} piksler`);
    }
  }
  function save() { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(widths)); } catch { /* Keep resizing usable without storage. */ } }
  for (const [side, handle] of [["left", left], ["right", right]]) {
    handle.addEventListener("pointerdown", event => {
      if (event.button !== 0) return;
      event.preventDefault();
      drag = { side, x: event.clientX, original: { ...widths } };
      workspace.dataset.resizing = "true";
      handle.setPointerCapture(event.pointerId);
    });
    handle.addEventListener("pointermove", event => {
      if (!drag || drag.side !== side) return;
      widths[side] = drag.original[side] + (event.clientX - drag.x) * (side === "left" ? 1 : -1);
      apply();
    });
    for (const type of ["pointerup", "pointercancel"]) handle.addEventListener(type, () => {
      if (!drag || drag.side !== side) return;
      if (type === "pointercancel") { widths = drag.original; apply(); } else save();
      drag = null; delete workspace.dataset.resizing;
    });
    handle.addEventListener("keydown", event => {
      if (!["ArrowLeft", "ArrowRight", "Home"].includes(event.key)) return;
      event.preventDefault();
      if (event.key === "Home") widths[side] = defaults[side];
      else widths[side] += (event.key === "ArrowRight" ? 20 : -20) * (side === "left" ? 1 : -1);
      apply(); save();
    });
    handle.addEventListener("dblclick", () => { widths[side] = defaults[side]; apply(); save(); });
  }
  window.addEventListener("resize", apply);
  apply();
}
