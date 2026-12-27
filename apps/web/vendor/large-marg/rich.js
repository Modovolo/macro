import {renderMarkdown} from "./markdown.js";

function node(parent, tag, text, style) {
  const el = parent.ownerDocument.createElement(tag);
  el.textContent = text;
  if (style) el.className = style;
  parent.append(el);
  return el;
}

function copy(parent, text, label) {
  const button = node(parent, "button", "Copy", "copy");
  button.setAttribute("aria-label", label);
  button.onclick = async () => {
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = "Copied";
    } catch { button.textContent = "Copy unavailable"; }
    setTimeout(() => { button.textContent = "Copy"; }, 2000);
  };
}

// A small lexer for common JS, Python, SQL, shell and JSON snippets.
const tokens = /(\/\/[^\n]*|#[^\n]*|--[^\n]*)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`[^`\n]*`)|(\b(?:async|await|const|let|var|function|return|class|def|from|import|export|if|then|elif|else|for|while|in|of|as|try|except|catch|raise|throw|new|select|where|join|and|or|order|by|limit|echo|fi)\b)|(\b(?:true|false|none|null|\d+(?:\.\d+)?)\b)/gi;
function highlight(code, text) {
  if (text.length > 50000) return;
  code.replaceChildren();
  let start = 0;
  for (const match of text.matchAll(tokens)) {
    code.append(text.slice(start,match.index));
    node(code,"span",match[0],match[1]?"comment":match[2]?"string":match[3]?"keyword":"literal");
    start = match.index + match[0].length;
  }
  code.append(text.slice(start));
}

export function renderReply(body, text, streaming = false) {
  body.className = "markdown";
  try {
    body.replaceChildren(renderMarkdown(text,body.ownerDocument,!streaming));
    for (const pre of body.querySelectorAll("pre")) {
      const code = pre.querySelector("code");
      const raw = code.textContent;
      const bar = body.ownerDocument.createElement("div");
      bar.className = "codebar";
      node(bar,"small",pre.dataset.language || "Code");
      if (!streaming) copy(bar,raw,"Copy code");
      pre.before(bar);
      if (!streaming) highlight(code,raw);
    }
  } catch { body.textContent = text; }
  if (text && !streaming) copy(body,text,"Copy response");
}

export function recommendations(reply, cards, options, context, valid) {
  for (const card of cards ?? []) {
    if (!card || (card.project_id != null && card.project_id !== context?.projectId)) continue;
    const box = node(reply,"div","","card");
    const part = card.candidate;
    node(box,"strong",card.title ?? part?.part_number ?? "Recommendation");
    if (part) node(box,"small",[card.line?.reference,part.manufacturer,part.stock != null && part.stock+" in stock"].filter(Boolean).join(" · "));
    node(box,"p",card.description ?? part?.notes ?? "");
    if (options.onRecommend) {
      const button = node(box,"button",options.recommendLabel ?? "Review");
      button.onclick = () => { if (valid() && box.parentNode === reply) options.onRecommend(card); };
    }
  }
}

export async function approve(reply, event, handler, signal) {
  if (!handler || typeof event.id !== "string" || !event.id || !event.name)
    throw Error("This tool request needs a host approval handler.");
  const box = node(reply,"div","","card");
  box.setAttribute("role","group");
  node(box,"strong","Allow "+event.name+"?");
  node(box,"pre",JSON.stringify(event.arguments ?? {},null,2));
  const buttons = node(box,"div","","choices");
  const decision = await new Promise(resolve => {
    const cancel = () => resolve(null);
    signal.addEventListener("abort",cancel,{once:true});
    for (const [label,approved] of [["Deny",false],["Approve once",true]]) {
      node(buttons,"button",label).onclick = () => {
        signal.removeEventListener("abort",cancel);
        buttons.remove();
        resolve(approved);
      };
    }
  });
  if (signal.aborted || decision === null) return;
  await handler(event,{approved:decision,signal});
  if (!signal.aborted) node(box,"small",decision?"Approved once":"Denied");
}
