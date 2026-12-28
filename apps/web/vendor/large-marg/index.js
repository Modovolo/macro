import {toolActivity, modelFooter, renderReply, recommendations, approve, approvalHandler, replyCard} from "./rich.js";
import {setupDock} from "./dock.js";
import {createTransport} from "./transport.js";
import {mountGame} from "./game.js";
import {theme} from "./theme.js";
export {createTransport};

export function mountChat(container, options = {}) {
  const features = options.features ?? {};
  const onApproval = options.onApproval ?? (options.approvalEndpoint
    ? approvalHandler(options.approvalEndpoint, options.fetch) : undefined);
  const transport = options.transport ?? createTransport(options);
  const document = container.ownerDocument;
  const host = document.createElement("div");
  const root = host.attachShadow({mode: "open"});
  // Only static markup enters the template. All conversation data is rendered as text.
  root.innerHTML = `<style>${theme}</style>
    <section aria-label="Chat">
      <header>
        <svg aria-hidden="true" viewBox="0 0 16 16" fill="currentColor" shape-rendering="crispEdges">
          <path fill-rule="evenodd" d="M7 1h2v3h4v2h2v7h-2v2H3v-2H1V6h2V4h4z M4 7v3h2V7z M10 7v3h2V7z M6 12v1h4v-1z"/>
        </svg>
        <div><h2></h2><small></small></div>
        <button type="button" aria-label="New conversation">+ New</button>
      </header>
      <main role="log" aria-label="Messages" tabindex="0"></main>
      <div role="alert"></div>
      <form>
        <textarea rows="1" maxlength="8000" aria-label="Message"></textarea>
        <button>Send</button>
      </form>
      <footer><output></output><small>Shift + Enter for a new line</small></footer>
    </section>`;
  const get = selector => root.querySelector(selector);
  const log = get("main"), draft = get("textarea"), status = get("output");
  const alert = get("[role=alert]"), submit = get("form button");
  get("h2").textContent = options.title ?? "Large Marg";
  draft.placeholder = options.placeholder ?? "Ask a question…";
  get("header").hidden = features.header === false;
  const tools = document.createElement("div");
  tools.className = "toolbar";
  get("header").after(tools);
  let models;
  if (options.models?.length && features.modelSelector !== false) {
    models = append(tools,"select","");
    models.setAttribute("aria-label","Model");
    for (const model of options.models) {
      const item = append(models,"option",model.label ?? model.id);
      item.value = model.id;
      item.disabled = model.configured === false;
    }
    models.onchange = () => {
      context.model = models.value;
      options.onModel?.(models.value);
    };
  }
  for (const action of options.toolbar ?? []) {
    const button = append(tools,"button",action.label);
    button.onclick = () => action.run({conversationId,context:structuredClone(context)});
  }
  const dock = options.dock ? setupDock(host,root,options.dock) : null;
  let disabled = options.disabled ?? "", generation = 0;
  let dismissReplies;
  function retireReplies() {
    dismissReplies?.();
    dismissReplies = undefined;
  }
  function setDisabled(reason = "") {
    disabled = reason;
    if (reason) { retireReplies(); stop(); }
    draft.disabled = submit.disabled = !!reason;
    if (!active) status.textContent = reason || "Ready";
  }
  let context, history, conversationId, active, destroyed = false;
  let lifecycle = new AbortController();
  function notifyBusy() {
    for (const control of tools.children) control.disabled = !!active;
    options.onBusy?.(!!active);
  }
  function extension(event, reply, signal = lifecycle.signal) {
    const renderer = options.renderers?.[event.type];
    if (!Object.hasOwn(options.renderers ?? {},event.type) || typeof renderer !== "function") return;
    return renderer(event, {reply,signal,context:structuredClone(context),conversationId});
  }
  function cards(reply, items, signal = lifecycle.signal) {
    if (!items?.length) return;
    const filtered = items.filter(card => card && (card.project_id == null || card.project_id === context.projectId));
    if (options.renderers?.recommendations)
      return extension({type:"recommendations",cards:filtered},reply,signal);
    recommendations(reply,filtered,options,context,()=>!signal.aborted && !destroyed);
  }
  function format(body, content) {
    if (features.markdown === false) body.textContent = content;
    else renderReply(body,content);
  }

  function append(parent, tag, text, className = "") {
    const element = document.createElement(tag);
    element.textContent = text;
    element.className = className;
    parent.append(element);
    return element;
  }

  function bubble(role, content) {
    const article = append(log, "article", "", role);
    append(article, "b", role === "user" ? "You" : options.title ?? "Large Marg");
    const body = append(article, "div", content);
    if (role === "assistant" && content) format(body,content);
    if (role === "user") extension({type:"user",text:content},body);
    return {article, body};
  }

  function idle() {
    const changed = !!active;
    active = null;
    if (changed) notifyBusy();
    draft.readOnly = false;
    submit.textContent = "Send";
    setDisabled(disabled);
    log.setAttribute("aria-busy", "false");
  }

  let game;
  function closeGame() {
    if (!game) return;
    const dispose = game;
    game = null;
    dispose();
    if (!destroyed && !disabled) draft.focus({preventScroll:true});
  }

  function stop() {
    closeGame();
    if (!active) return;
    const {controller, turnDraft, user, reply} = active;
    idle();
    controller.abort();
    user.remove();
    reply.remove();
    draft.value = turnDraft;
    status.textContent = "Stopped";
  }

  function load({context: next = context, label = get("header small").textContent,
                 conversationId: id = null, messages = []} = {}) {
    if (destroyed) return;
    stop();
    idle();
    retireReplies();
    generation++;
    lifecycle.abort();
    lifecycle = new AbortController();
    context = structuredClone(next);
    conversationId = id;
    if (models) {
      const available = [...models.options].filter(item=>!item.disabled);
      models.value = available.find(item=>item.value===context.model)?.value ?? available[0]?.value ?? "";
      context.model = models.value;
    }
    options.onContext?.(structuredClone(context),lifecycle.signal);
    get("header small").textContent = label;
    draft.value = alert.textContent = "";
    log.replaceChildren();
    history = messages.filter(m => ["user", "assistant"].includes(m.role) && typeof m.content === "string")
      .map(({role, content}) => ({role, content}));
    for (const message of messages) {
      if (!["user","assistant"].includes(message.role) || typeof message.content !== "string") continue;
      const {article, body} = bubble(message.role,message.content);
      if (message.role === "assistant") {
        if (features.toolActivity !== false && Array.isArray(message.toolActivity))
          for (const tool of message.toolActivity) toolActivity(article, body, tool);
        cards(article,message.cards);
        if (features.modelFooter !== false) modelFooter(article, message.execution);
      }
    }
    if (!history.length) {
      const intro = append(log, "aside", "");
      append(intro, "h3", options.greeting ?? "How can I help?");
      for (const prompt of options.suggestions ?? []) {
        append(intro, "button", prompt).onclick = () => { draft.value = prompt; draft.focus(); };
      }
    }
    log.scrollTop = log.scrollHeight;
    options.onLoad?.({conversationId, count:history.length});
  }

  async function send(message = draft.value, {reference,preserveDraft=false,quickReply=false} = {}) {
    message = message.trim();
    if (destroyed || active || disabled || !message) return false;
    if (message === "/game") {
      if (features.game === false) {
        alert.textContent = "Game disabled in this chat.";
        return false;
      }
      if (!game) {
        if (draft.value.trim() === message) draft.value = "";
        alert.textContent = "";
        dock?.collapse(false);
        game = mountGame(get("section"), closeGame);
      }
      return true;
    }
    if (game) closeGame();
    if (message.length > 8000) {
      alert.textContent = "Limit your message to 8,000 characters.";
      return false;
    }
    retireReplies();
    log.querySelector("aside")?.remove();
    const user = bubble("user", message).article;
    const {article: reply, body} = bubble("assistant", "");
    const controller = new AbortController();
    const turn = active = {controller, turnDraft:preserveDraft ? draft.value : message, user, reply};
    const signal = AbortSignal.any([controller.signal,lifecycle.signal]);
    notifyBusy();
    if (!preserveDraft) draft.value = "";
    alert.textContent = "";
    draft.readOnly = true;
    submit.textContent = "Stop";
    status.textContent = "Thinking…";
    log.setAttribute("aria-busy", "true");
    log.scrollTop = log.scrollHeight;
    let request;
    const approvals = new Set();
    let content = "", done, follow = true, fenced = false, preview;
    try {
      const events = transport({message, reference, quickReply, conversationId, context: structuredClone(context),
        history: history.slice(-20), signal: controller.signal});
      for await (const event of events) {
        if (active !== turn) return false;
        follow = log.scrollHeight - log.clientHeight - log.scrollTop < 64;
        if (event.type === "done") { done = event; break; }
        if (event.type === "error") throw Error(event.message);
        if (event.type === "text") {
          content += event.text;
          if (features.markdown !== false && !fenced)
            fenced = /(?:`{3}|~{3})/.test(content.slice(-event.text.length - 2));
          if (!fenced) body.append(document.createTextNode(event.text));
          else if (!preview) {
            // Coalesce deltas. Highlighting and copy controls wait for the final text.
            preview = setTimeout(() => {
              preview = undefined;
              if (active !== turn) return;
              const stick = log.scrollHeight - log.clientHeight - log.scrollTop < 64;
              renderReply(body, content, true);
              if (stick) log.scrollTop = log.scrollHeight;
            }, 80);
          }
          status.textContent = "Responding…";
        } else if (event.type === "input_request") {
          if (typeof event.question !== "string" || !event.question.trim() || event.question.length > 1000 || request)
            throw Error("Invalid input request.");
          request = event;
        } else if (event.type === "approval") {
          if (features.approvals === false) throw Error("Tool approvals disabled.");
          if (approvals.has(event.id)) throw Error("Duplicate tool approval request.");
          approvals.add(event.id);
          status.textContent = "Awaiting approval";
          const decision = approve(reply,event,onApproval,signal);
          log.scrollTop = log.scrollHeight;
          const recorded = await decision;
          if (active !== turn) return false;
          if (!recorded) {
            // Do not consume a continuation after an expired or unverified decision.
            controller.abort();
            format(body,content);
            idle();
            return false;
          }
          status.textContent = "Thinking…";
        } else if (event.type === "recommendations" && (options.renderers?.recommendations || !options.onEvent)) {
          await cards(reply,event.cards,signal);
        } else if (event.type === "image" && features.attachments === false) {
          continue;
        } else if (Object.hasOwn(options.renderers ?? {},event.type)) {
          await extension(event,reply,signal);
        } else if (event.type === "tool") {
          if (features.toolActivity !== false) toolActivity(reply, body, event);
        } else if (event.type === "progress") {
          const detail = append(reply, "small", event.label || event.name || event.text);
          reply.insertBefore(detail, body);
        } else if (options.onEvent) {
          await options.onEvent(event, {reply, signal});
          if (active !== turn) return false;
        } else if (event.type === "image" || event.type === "recommendations") {
          append(reply, "small", event.caption || (event.cards?.length ?? 0) + " recommendations");
        }
        if (active !== turn) return false;
        if (follow) log.scrollTop = log.scrollHeight;
      }
      if (active !== turn) return false;
      if (!done) throw Error("The reply was interrupted.");
    } catch (error) {
      if (active !== turn) return false;
      stop();
      status.textContent = "Retry";
      alert.textContent = error.message || "Unable to send message.";
      options.onError?.(error);
      return false;
    } finally {
      clearTimeout(preview);
    }
    const lead = content;
    if (request) content += (content ? "\n\n" : "") + request.question;
    if (request && features.markdown !== false) renderReply(body,lead,false,content);
    else format(body,lead);
    if (!approvals.size && features.quickReplies !== false) {
      const dismiss = replyCard(body,request,answer => {
        if (!dismiss || dismissReplies !== dismiss || destroyed || disabled || active || signal.aborted) return;
        if (answer == null) draft.focus();
        else void send(answer,{preserveDraft:true,quickReply:true});
      });
      dismissReplies = dismiss;
    }
    if (request && !dismissReplies) format(body,content);
    if (features.modelFooter !== false) modelFooter(reply, done.execution);
    if (follow) log.scrollTop = log.scrollHeight;
    conversationId = done.conversation_id ?? conversationId;
    history.push({role: "user", content: message}, {role: "assistant", content});
    idle();
    options.onDone?.(done);
    return true;
  }

  get("header button").onclick = () => { load(); draft.focus(); options.onNew?.(); };
  get("form").onsubmit = event => {
    event.preventDefault();
    if (active) stop();
    else void send();
    if (!game) draft.focus();
  };
  draft.onkeydown = event => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (!active) void send();
    }
  };
  container.append(host);
  load({context: options.context ?? {}, label: options.label ?? "", messages: options.messages,
    conversationId: options.conversationId});
  return {send, stop, load, setDisabled,
    get conversationId() { return conversationId; },
    getDraft: () => draft.value,
    setDraft(value) { if (!destroyed) draft.value = value; },
    setModel(value) {
      if (active || destroyed) return false;
      if (models) {
        if (![...models.options].some(item=>item.value===value && !item.disabled)) return false;
        models.value = value;
      }
      context.model = value;
      return true;
    },
    clear: () => load(),
    async deleteConversation() {
      if (!options.onDelete || active || destroyed || conversationId == null) return false;
      const scope = generation;
      const removed = await options.onDelete(conversationId,lifecycle.signal);
      if (removed === false || destroyed || scope !== generation || active) return false;
      load();
      return true;
    },
     get busy() {return !!active;}, collapse:dock?.collapse, focus: () => (game ? get(".game canvas") : draft).focus(), destroy() {
    retireReplies();
    destroyed = true;
    stop();
    lifecycle.abort();
    dock?.destroy();
    host.remove();
  }};
}
