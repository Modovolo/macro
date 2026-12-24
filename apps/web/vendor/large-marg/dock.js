// Right-hand panel. The host owns placement and may reserve space with onResize.
export function setupDock(host, root, options) {
  const doc = host.ownerDocument;
  const handle = doc.createElement("div");
  handle.className = "resize";
  handle.tabIndex = 0;
  handle.setAttribute("role","separator");
  handle.setAttribute("aria-label","Chat width");
  handle.setAttribute("aria-orientation","vertical");
  const toggle = doc.createElement("button");
  toggle.className = "toggle";
  root.querySelector("header").append(toggle);
  root.append(handle);
  let width = options.width ?? 420, collapsed, last;
  function layout() {
    const max = Math.min(options.maxWidth ?? 850,doc.documentElement.clientWidth || 850);
    const min = Math.min(options.minWidth ?? 300,max);
    const actual = Math.round(Math.max(min,Math.min(max,width)));
    host.style.width = collapsed ? "auto" : actual+"px";
    host.style.maxWidth = "100%";
    handle.setAttribute("aria-valuemin",min);
    handle.setAttribute("aria-valuemax",max);
    handle.setAttribute("aria-valuenow",actual);
    const next = collapsed ? 0 : actual;
    if (last !== next) { last = next; options.onResize?.(next); }
  }
  function collapse(value = true) {
    collapsed = value;
    host.toggleAttribute("data-collapsed",value);
    handle.hidden = value;
    toggle.textContent = value ? "Open chat" : "−";
    toggle.setAttribute("aria-label",value ? "Open chat" : "Collapse chat");
    toggle.setAttribute("aria-expanded",String(!value));
    layout();
  }
  toggle.onclick = () => collapse(!collapsed);
  handle.onkeydown = event => {
    if (!["ArrowLeft","ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    width = last + (event.key === "ArrowLeft" ? 20 : -20);
    layout();
    width = last;
  };
  let start;
  handle.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0) return;
    start = event.clientX + last;
    handle.setPointerCapture(event.pointerId);
  };
  handle.onpointermove = event => {
    if (!handle.hasPointerCapture(event.pointerId)) return;
    width = start - event.clientX;
    layout();
    width = last;
  };
  collapse(!!options.collapsed);
  doc.defaultView.addEventListener("resize",layout);
  return {collapse, destroy() { doc.defaultView.removeEventListener("resize",layout); options.onResize?.(0); }};
}
