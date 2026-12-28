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

export function renderReply(body, text, streaming = false, original = text) {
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
  if (original && !streaming) copy(body,original,"Copy response");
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

// Only a trusted host event can open a card. Never interpret model text as a decision.
export async function approve(reply, event, handler, signal) {
  if (signal.aborted) return false;
  const {id, name, summary, expires_at: deadline} = event;
  if (typeof id !== "string" || !id.trim() || typeof name !== "string" || !name.trim() ||
      (deadline != null && !Number.isSafeInteger(deadline)))
    throw Error("Invalid approval request.");
  const box = node(reply,"div","","card approval");
  box.setAttribute("role","group");
  box.setAttribute("aria-label","Confirm action");
  const label = node(box,"small","Confirmation required");
  node(box,"strong",name);
  if (typeof summary === "string" && summary.trim()) node(box,"p",summary);
  if (event.arguments != null) node(box,"pre",JSON.stringify(event.arguments,null,2));
  const state = node(box,"small","");
  state.setAttribute("role","status");
  if (!handler) {
    label.textContent = "Unavailable";
    state.textContent = "Confirmation unavailable in this chat. Nothing sent.";
    return false;
  }
  if (deadline != null) state.textContent = "Confirm by " + new Date(deadline).toLocaleTimeString();
  const buttons = node(box,"div","","choices");
  const decision = await new Promise(resolve => {
    let timer, settled = false;
    function finish(value) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort",cancel);
      buttons.remove();
      resolve(deadline != null && Date.now() >= deadline ? null : value);
    }
    const cancel = () => finish(null);
    signal.addEventListener("abort",cancel,{once:true});
    for (const [label,approved] of [["Cancel",false],["Confirm",true]]) {
      const button = node(buttons,"button",label);
      button.type = "button";
      button.onclick = () => finish(approved);
    }
    if (deadline != null) {
      function checkExpiry() {
        const remaining = deadline - Date.now();
        if (remaining <= 0) cancel();
        else timer = setTimeout(checkExpiry,Math.min(remaining,2147483647));
      }
      checkExpiry();
    }
  });
  label.textContent = "Action review";
  if (signal.aborted || decision === null) {
    state.textContent = signal.aborted ? "Stopped." : "Request expired. Nothing sent.";
    return false;
  }
  state.textContent = decision ? "Confirming…" : "Cancelling…";
  try {
    const result = await handler(event,{approved:decision,signal});
    if (!signal.aborted) state.textContent = result?.message || (decision ? "Confirmed" : "Cancelled");
    return !signal.aborted;
  } catch {
    if (!signal.aborted) state.textContent = "Could not verify the result. Check the current state before trying again.";
    return false;
  }
}

// The host configures a fixed same-origin route. Never take a URL or action arguments from the event.
export function approvalHandler(endpoint, request = globalThis.fetch) {
  if (typeof endpoint !== "string" || !/^\/(?![\/\\])/.test(endpoint) || /[\x00-\x1f]/.test(endpoint))
    throw Error("Use a same-origin approval path.");
  return async ({id,conversation_id},{approved,signal}) => {
    const response = await request(endpoint, {
      method:"POST", credentials:"same-origin", mode:"same-origin", redirect:"error",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({id,conversation_id,approved}), signal
    });
    if (!response.ok) throw Error("Approval failed.");
    const result = await response.json();
    if (typeof result?.message !== "string" || !result.message.trim()) throw Error("Missing decision result.");
    return result;
  };
}


// Reply choices only send ordinary chat text. They never dispatch a tool decision.
export function suggestedReplies(question) {
  if (!question || question.length > 500 || /[\r\n]|\b(?:passphrase|token|password|confirmation code|reply exactly|type exactly)\b/i.test(question)) return null;
  if (/^(?:please )?reply (?:with )?["'“]?yes["'”]? to (?:continue|proceed)[.!]?$/i.test(question))
    return ["No", "Yes"];
  if (!/^[^?]+\?$/.test(question)) return null;
  if (/^(?:would you like|do you want|should (?:I|we)|shall (?:I|we)|may I|can I|want me to|ready to|is (?:this|that) (?:correct|right)|are you (?:ready|sure))\b/i.test(question))
    return /\bor\b/i.test(question) ? [] : ["No", "Yes"];
  return /^(?:which|what|where|when|how (?:many|much|would you)|could you|can you|would you (?:prefer|provide))\b/i.test(question) ? [] : null;
}

export function replyCard(body, request, respond) {
  // Inspect the completed final paragraph only. Exclude code, examples and quotations.
  const copyButton = body.lastElementChild?.matches(".copy") ? body.lastElementChild : null;
  const last = copyButton ? copyButton.previousElementSibling : body.lastElementChild;
  const list = !request && last?.matches("ul,ol") ? last : null;
  const paragraph = list ? list.previousElementSibling : last;
  let choices = request?.choices ?? [];
  if (!request) {
    if (!paragraph?.matches("p") || paragraph.querySelector("a, br") ||
        paragraph.firstElementChild?.matches("code") && paragraph.childNodes.length === 1) return;
    const question = paragraph.textContent.trim();
    choices = suggestedReplies(question);
    if (list) {
      if (!/^(?:which|what|would you prefer)\b/i.test(question) || !choices ||
          list.querySelector("a, ul, ol, br") || list.children.length < 2) return;
      choices = Array.from(list.children,item => item.textContent.trim());
    }
  }
  if (!Array.isArray(choices) || choices.length > 5 || choices.some(choice =>
    typeof choice !== "string" || !choice || choice.length > 80 || choice !== choice.trim() ||
    /^[!/@]|[\x00-\x1f\x7f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/.test(choice))) return;
  const box = node(body,"div","","card response");
  box.setAttribute("role","group");
  box.setAttribute("aria-label","Reply to assistant");
  if (copyButton) copyButton.before(box);
  const label = node(box,"small","Your reply");
  if (request) node(box,"p",request.question);
  else {
    paragraph.before(box);
    box.append(paragraph);
    if (list) list.hidden = true;
  }
  const buttons = node(box,"div","","choices");
  for (const text of new Set(choices)) {
    const button = node(buttons,"button",text);
    button.type = "button";
    button.onclick = () => respond(text);
  }
  if (!choices.length) {
    const button = node(buttons,"button","Write a reply");
    button.type = "button";
    button.onclick = () => respond(null);
  }
  return () => {
    if (list) list.hidden = false;
    buttons.remove();
    label.remove();
    box.replaceWith(...box.childNodes);
  };
}

// Only structured host events can create activity rows. Never stringify tool payloads.
export function toolActivity(article, body, event) {
  const row = node(article, "div", "", "tool-activity");
  row.setAttribute("role", "status");
  const svg = article.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = article.ownerDocument.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", "M14 6l4 4 4-4a6 6 0 0 1-8 7L6 21a2.12 2.12 0 0 1-3-3l8-8a6 6 0 0 1 7-8Z");
  svg.append(path);
  row.append(svg);
  const failed = event?.failed === true;
  row.classList.toggle("failed", failed);
  const detail = node(row, "span", "");
  node(detail, "strong", failed ? "Tool failed" : "Tool call");
  const label = [event?.label, event?.name, event?.text].find(v => typeof v === "string" && v.trim());
  if (label) {
    const text = label.trim().replace(/\s+/g, " ").replace(/_/g, " ").replace(/^\w/, c => c.toUpperCase());
    node(detail, "small", text.length > 160 ? text.slice(0, 159) + "…" : text);
  }
  article.insertBefore(row, body);
}

export function modelFooter(article, execution) {
  const {model, tier} = execution ?? {};
  if (typeof model !== "string" || !/^[\w][\w.:/@+-]{0,119}$/.test(model) || /^(large-marg|auto)$/i.test(model)) return;
  const prefix = typeof tier === "string" && /^[\w-]{1,32}$/.test(tier) ? tier + " · " : "";
  const footer = node(article, "div", prefix + model, "model-footer");
  footer.setAttribute("aria-label", "Responding model " + model);
}
