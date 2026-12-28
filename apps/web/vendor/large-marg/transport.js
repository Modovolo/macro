// Browser requests go through the host application's authenticated backend.
const endpoints = {
  fleet: "/api/fleet/agent/turns",
  partfinder: "/api/assistant/turns",
  tradepapi: "/api/momentum-assistant/turns",
  marg: "/api/large-marg/chat/completions"
};

function payload(adapter, {message, history = [], conversationId = null, context = {}, reference = null}) {
  const turn = {message, conversation_id: conversationId};
  if (adapter === "fleet") return turn;
  if (adapter === "partfinder") {
    if (context.projectId == null) throw Error("Select a project first.");
    return {...turn, project_id: context.projectId, model: context.model, reference};
  }
  const previous = history.slice(-20).map(({role, content}) => ({role, content}));
  if (adapter === "tradepapi") {
    const {symbol, provider, session, timeframe} = context;
    if (!symbol || !provider || !session || !timeframe) throw Error("Select a chart first.");
    return {message, history: previous, context: {symbol, provider, session, timeframe}};
  }
  return {model: "large-marg", stream: true, messages: [...previous, {role: "user", content: message}]};
}

async function* packets(body) {
  if (!body) throw Error("Missing response stream.");
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "";
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) break;
      pending += value;
      let boundary;
      while ((boundary = /\r?\n\r?\n/.exec(pending))) {
        const packet = pending.slice(0, boundary.index);
        pending = pending.slice(boundary.index + boundary[0].length);
        const data = packet.split(/\r?\n/).filter(line => line.startsWith("data:"))
          .map(line => line.slice(5).trimStart()).join("\n");
        if (data) yield data;
      }
      if (pending.length > 2_000_000) throw Error("Oversized event.");
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export function createTransport({adapter = "marg", endpoint, fetch: request = globalThis.fetch} = {}) {
  if (!Object.hasOwn(endpoints, adapter)) throw Error("Unknown chat adapter.");
  const url = endpoint ?? endpoints[adapter];
  if (typeof url !== "string" || !/^\/(?![\/\\])/.test(url) || /[\x00-\x1f]/.test(url))
    throw Error("Use a same-origin chat path.");

  return async function* events(turn) {
    const response = await request(url, {
      method: "POST", credentials: "same-origin", mode: "same-origin", redirect: "error",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify(payload(adapter, turn)), signal: turn.signal
    });
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      const detail = error?.detail ?? error?.error?.message ?? error?.error;
      throw Object.assign(Error(typeof detail === "string" ? detail : "Chat request failed (" + response.status + ")."),
        {status: response.status});
    }
    if (adapter === "tradepapi") {
      const {reply, tools, execution, toolActivity} = await response.json();
      if (typeof reply !== "string" || !reply.trim()) throw Error("Empty assistant reply.");
      if (Array.isArray(toolActivity)) {
        for (const {name, failed} of toolActivity) yield {type: "tool", name, failed};
      } else if (Array.isArray(tools)) for (const label of tools) yield {type: "tool", label};
      yield {type: "text", text: reply};
      yield execution ? {type: "done", execution} : {type: "done"};
      return;
    }
    let model = response.headers?.get?.("x-harness-model");
    const tier = response.headers?.get?.("x-harness-tier");
    for await (const data of packets(response.body)) {
      if (adapter === "marg" && data === "[DONE]") {
        yield model ? {type: "done", execution: {model, ...(tier && {tier})}} : {type: "done"};
        return;
      }
      const event = JSON.parse(data);
      if (event.type === "error" || event.error)
        throw Error(event.error?.message || event.message || "Assistant failed.");
      if (adapter === "marg") {
        if (event.model && event.model !== "large-marg") model = event.model;
        if (event.type === "tool") yield event;
        const delta = event.choices?.[0]?.delta;
        if (delta?.tool_calls) throw Error("Handle tool calls on the application server.");
        if (delta?.content) yield {type: "text", text: delta.content};
      } else {
        yield event;
        if (event.type === "done") return;
      }
    }
    throw Error("The reply was interrupted.");
  };
}
