import { useNavigate } from '@app/lib/split-router';
import { fireAndForget } from '@core/util/fireAndForget';
import { throwOnErr } from '@core/util/result';
import { answerAgentSessionToolApproval } from '@queries/agent-session/tool-approvals';
import { useAgentsQuery } from '@queries/agents/agents';
import { useConnectors } from '@queries/connectors';
import { agentHarnessServiceClient as sessions } from '@service-agent-harness/client';
import { cognitionApiServiceClient as core } from '@service-cognition/client';
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  onMount,
  Show,
} from 'solid-js';
import { mountChat } from '../../../vendor/large-marg';
import { activity, monitored } from './core/activity';
import {
  addTasks,
  graph,
  newThread,
  plan,
  ready,
  type Task,
  type Thread,
  thread,
} from './core/plan';
import './workspace.css';

type Props = {
  owner: string;
  full: boolean;
  visible: boolean;
  close: () => void;
  width: number;
  resize: (n: number) => void;
};

function connectionsLabel(
  mcp: import('@service-storage/generated/schemas/agentMcpServers').AgentMcpServers
) {
  if (mcp.scope === 'selected')
    return (
      mcp.servers.map((s) => s.server_name).join(', ') || 'No selected apps'
    );
  return 'Owner connections';
}
export default function Workspace(props: Props) {
  const navigate = useNavigate();
  const storage = 'orchestration.v1.' + props.owner;
  const [warning, warn] = createSignal('');
  let snapshot: string | null = null;
  function restore() {
    try {
      snapshot = localStorage.getItem(storage);
      return thread.array().parse(JSON.parse(snapshot ?? '[]'));
    } catch {
      warn('Saved conversations could not be read.');
      return [];
    }
  }
  const saved = restore();
  const [threads, setThreads] = createSignal<Thread[]>(
    saved.length ? saved : [newThread()]
  );
  const current = () => threads()[0];
  const watched = createMemo(() => monitored(current().tasks));
  const map = createMemo(() => graph(current().tasks));
  const positions = createMemo(
    () => new Map(map().nodes.map((n) => [n.task.id, n]))
  );
  const [busy, setBusy] = createSignal(false);
  const [panel, setPanel] = createSignal(false);
  const [context, setContext] = createSignal('');
  const [selected, setSelected] = createSignal<string[]>([]);
  const roster = useAgentsQuery(() => props.visible);
  const connections = useConnectors({ enabled: () => props.visible });
  const apps = () => connections.list().filter((a) => a.status === 'connected');
  const agents = createMemo(() =>
    (roster.data ?? []).filter(
      (a) =>
        !a.stopped_reason &&
        !a.harness_id &&
        !a.auto_accept_permissions &&
        !a.bot.deleted_at
    )
  );
  const options = () =>
    agents().map((a) => ({ name: a.bot.name, id: a.bot.id }));
  const [launching, setLaunching] = createSignal('');
  const [notice, setNotice] = createSignal('');
  let root!: HTMLDivElement;
  let chat: ReturnType<typeof mountChat>;
  let disposed = false;
  function save(next: Thread[]) {
    if (disposed) return;
    setThreads(next);
    try {
      if (localStorage.getItem(storage) !== snapshot) {
        warn(
          'Another tab changed this workspace. Reload before starting work. New edits are in memory only.'
        );
        return;
      }
      const json = JSON.stringify(next);
      localStorage.setItem(storage, json);
      snapshot = json;
      warn('');
    } catch {
      warn('Browser storage unavailable or full. Changes are in memory only.');
    }
  }
  function change(next: Thread) {
    save([next, ...threads().slice(1)]);
  }
  function update(id: string, patch: Partial<Task>) {
    change({
      ...current(),
      tasks: current().tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)),
    });
  }
  function switchTo(next: Thread, remove = false) {
    const others = threads().filter(
      (t) =>
        t.id !== next.id &&
        (!remove || t.id !== current().id) &&
        (t.messages.length || t.tasks.length)
    );
    save([next, ...others]);
    setContext('');
    setSelected([]);
    setNotice('');
    setPanel(false);
    chat.load({ messages: next.messages });
  }
  async function launch(task: Task) {
    if (
      launching() ||
      !ready(task, current().tasks) ||
      !task.prompt.trim() ||
      !agents().some((a) => a.bot.id === task.bot)
    )
      return;
    const id = task.id;
    setLaunching(id);
    setNotice('');
    // Persist the caller-assigned ID before sending. An ambiguous network failure must never dispatch twice.
    update(task.id, { session: id });
    if (warning()) {
      update(task.id, { session: undefined });
      setLaunching('');
      return;
    }
    try {
      const result = await throwOnErr(() =>
        sessions.create({ id, botId: task.bot, prompt: task.prompt })
      );
      if (result.session.id !== id) throw Error();
    } catch {
      if (!disposed)
        setNotice(
          'Launch unconfirmed. Check the linked session in Agents before creating another task.'
        );
    } finally {
      setLaunching('');
    }
  }
  onMount(() => {
    chat = mountChat(root, {
      title: 'Large Marg',
      features: { game: false },
      messages: current().messages,
      greeting: 'What should we coordinate?',
      placeholder: 'Ask a question or describe a goal…',
      onNew: () => switchTo(newThread()),
      onBusy: setBusy,
      async *transport({ message, history, signal }) {
        const rosterSnapshot = options();
        const names = apps()
          .filter((a) => selected().includes(a.key))
          .map((a) => a.name);
        const submittedContext = context();
        const payload = JSON.stringify({
          history: history
            .slice(-6)
            .map((m) => ({ ...m, content: m.content.slice(0, 2000) })),
          agents: rosterSnapshot.map((a) => a.name),
          connectedApps: names,
          context: submittedContext,
          assignments: current()
            .tasks.slice(-12)
            .map((t) => ({
              title: t.title,
              status: t.accepted
                ? 'accepted'
                : t.session
                  ? 'delegated'
                  : 'proposed',
            })),
          message,
        });
        if (new TextEncoder().encode(payload).length > 48000)
          throw Error('Shorten the context or start a new conversation.');
        const response = await core.planWork(payload, signal);
        if (response.isErr())
          throw Error(
            'Planning unavailable. Check your connection and the Core integration.'
          );
        if (signal.aborted || disposed) return;
        const result = plan(response.value.advice);
        const additions = addTasks(result.tasks, rosterSnapshot);
        yield { type: 'text', text: result.answer };
        if (signal.aborted || disposed) return;
        change({
          ...current(),
          messages: [
            ...current().messages,
            { role: 'user', content: message },
            { role: 'assistant', content: result.answer },
          ],
          tasks: [...current().tasks, ...additions],
        });
        if (context() === submittedContext) setContext('');
        if (additions.length) setPanel(true);
        yield { type: 'done' };
      },
    });
  });
  onCleanup(() => {
    disposed = true;
    chat?.destroy();
  });
  function TaskCard(p: { id: string }) {
    const task = () => current().tasks.find((t) => t.id === p.id)!;
    const position = (id: string) =>
      current().tasks.findIndex((t) => t.id === id) + 1;
    const agent = () => agents().find((a) => a.bot.id === task().bot);
    const [editing, edit] = createSignal(false);
    return (
      <article class="lm-task" id={'lm-' + p.id}>
        <div class="lm-line">
          <b>
            {position(p.id)} · {task().title}
          </b>
          <span>
            {task().accepted
              ? 'Accepted'
              : task().session
                ? 'Delegated'
                : ready(task(), current().tasks)
                  ? 'Ready'
                  : 'Waiting'}
          </span>
        </div>
        <Show when={task().depends.length}>
          <div class="lm-links">
            After{' '}
            <For each={task().depends}>
              {(id) => (
                <button
                  type="button"
                  onClick={() =>
                    document
                      .getElementById('lm-' + id)
                      ?.scrollIntoView({ block: 'nearest' })
                  }
                >
                  ↳ {position(id)}
                </button>
              )}
            </For>
          </div>
        </Show>
        <Show
          when={!task().session}
          fallback={
            <div class="lm-note">{agent()?.bot.name ?? task().agent}</div>
          }
        >
          <select
            aria-label="Assign agent"
            value={task().bot}
            onChange={(e) => update(p.id, { bot: e.currentTarget.value })}
          >
            <option value="">Choose an agent</option>
            <For each={agents()}>
              {(a) => (
                <option value={a.bot.id}>
                  {a.bot.name} · @{a.bot.handle}
                </option>
              )}
            </For>
          </select>
          <Show when={agent()}>
            {(a) => (
              <small>
                {connectionsLabel(a().mcp)} · {a().default_model}
              </small>
            )}
          </Show>
        </Show>
        <details open={editing() && !task().session}>
          <summary>Agent instructions</summary>
          <textarea
            aria-label="Agent instructions"
            rows={5}
            maxLength={6000}
            readOnly={!!task().session}
            value={task().prompt}
            onInput={(e) => update(p.id, { prompt: e.currentTarget.value })}
          />
        </details>
        <Show
          when={task().session}
          keyed
          fallback={
            <Show
              when={editing()}
              fallback={
                <button
                  type="button"
                  disabled={!ready(task(), current().tasks) || !agent()}
                  onClick={() => edit(true)}
                >
                  Review handoff
                </button>
              }
            >
              <small>
                Only these instructions go to this agent. Its existing tool
                permissions apply.
              </small>
              <button
                type="button"
                class="lm-primary"
                disabled={!!launching() || !task().prompt.trim() || !agent()}
                onClick={() =>
                  fireAndForget(launch(task()), 'orchestrator.launch')
                }
              >
                Approve and start
              </button>
              <button type="button" onClick={() => edit(false)}>
                Cancel
              </button>
            </Show>
          }
        >
          {(id) => (
            <Session
              id={id}
              accepted={task().accepted}
              owner={props.owner}
              automatic={watched().has(id)}
              visible={props.visible && !task().accepted && launching() !== id}
              accept={() => update(p.id, { accepted: true })}
              attach={(text) => {
                setContext(text.slice(0, 6000));
                setPanel(false);
              }}
            />
          )}
        </Show>
      </article>
    );
  }
  return (
    <div class="lm-frame" data-mode={props.full ? 'page' : 'dock'}>
      <Show when={!props.full}>
        <div
          class="lm-resize"
          role="separator"
          aria-label="Resize chat"
          aria-orientation="vertical"
          aria-valuenow={props.width}
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
              props.resize(props.width + (e.key === 'ArrowLeft' ? 24 : -24));
          }}
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId))
              props.resize(window.innerWidth - e.clientX);
          }}
        />
      </Show>
      <header class="lm-line">
        <strong>Orchestrator</strong>
        <button
          type="button"
          onClick={() =>
            fireAndForget(navigate('/harness'), 'orchestrator.harness')
          }
        >
          Harness
        </button>
        <Show when={!props.full}>
          <button
            type="button"
            onClick={() =>
              fireAndForget(navigate('/orchestrator'), 'orchestrator.open')
            }
          >
            Full page ↗
          </button>
          <button
            type="button"
            onClick={props.close}
            aria-label="Collapse chat"
          >
            Close
          </button>
        </Show>
      </header>
      <div class="lm-line">
        <select
          aria-label="Conversation"
          disabled={busy() || !!launching()}
          value={current().id}
          onChange={(e) => {
            const next = threads().find((t) => t.id === e.currentTarget.value);
            if (next) switchTo(next);
          }}
        >
          <For each={threads()}>
            {(t) => (
              <option value={t.id}>
                {t.messages[0]?.content.slice(0, 48) ?? 'New conversation'}
              </option>
            )}
          </For>
        </select>
        <button
          type="button"
          disabled={busy() || !!launching()}
          onClick={() => {
            if (
              window.confirm(
                'Remove this conversation from this browser? Agent sessions will continue in Agents.'
              )
            )
              switchTo(threads()[1] ?? newThread(), true);
          }}
        >
          Delete
        </button>
        <button
          type="button"
          class="lm-toggle"
          onClick={() => setPanel((v) => !v)}
        >
          {panel() ? 'Chat' : 'Plan · ' + current().tasks.length}
        </button>
      </div>
      <Show when={notice() || warning()}>
        <div role="alert">{notice() || warning()}</div>
      </Show>
      <div class="lm-body" data-panel={panel()}>
        <div class="lm-chat">
          <details class="lm-context" open={!!context()}>
            <summary>
              Context · {selected().length}{' '}
              {selected().length === 1 ? 'app' : 'apps'} · {context().length}{' '}
              characters
            </summary>
            <small>
              Selection shares app names for planning. Agents retain their own
              permissions.
            </small>
            <div class="lm-tags">
              <For
                each={apps()}
                fallback={<small>No connected apps found</small>}
              >
                {(app) => (
                  <label>
                    <input
                      type="checkbox"
                      checked={selected().includes(app.key)}
                      onChange={(e) =>
                        setSelected((prev) =>
                          e.currentTarget.checked
                            ? [...prev, app.key]
                            : prev.filter((k) => k !== app.key)
                        )
                      }
                    />
                    {app.name}
                  </label>
                )}
              </For>
            </div>
            <textarea
              aria-label="Context for next message"
              placeholder="Add details or paste a verified result for the next request"
              maxLength={6000}
              value={context()}
              onInput={(e) => setContext(e.currentTarget.value)}
            />
          </details>
          <div class="lm-messages" ref={root} />
          <small>
            Saved in this browser. Core sends your message, recent chat, agent
            names, task titles and status, selected app names and added context
            to its provider.
          </small>
        </div>
        <section class="lm-board" aria-label="Execution plan">
          <div class="lm-line">
            <strong>Execution plan</strong>
            <span>
              {current().tasks.filter((t) => t.accepted).length} /{' '}
              {current().tasks.length}
            </span>
          </div>
          <p>
            {agents().length} eligible{' '}
            {agents().length === 1 ? 'agent' : 'agents'} · {apps().length}{' '}
            connected {apps().length === 1 ? 'app' : 'apps'}
          </p>
          <Show when={current().tasks.length > 1}>
            <div class="lm-map" aria-label="Task dependencies">
              <div
                style={{
                  position: 'relative',
                  width: map().width + 'px',
                  height: map().height + 'px',
                }}
              >
                <svg
                  width={map().width}
                  height={map().height}
                  aria-hidden="true"
                >
                  <For each={map().nodes}>
                    {(end) => (
                      <For each={end.task.depends}>
                        {(id) => (
                          <Show when={positions().get(id)}>
                            {(start) => (
                              <path
                                d={`M${start().x} ${start().y} C${start().x + 42} ${start().y},${end.x - 42} ${end.y},${end.x} ${end.y}`}
                                stroke={
                                  start().task.accepted ? '#77ead9' : '#788cac'
                                }
                                stroke-width="2"
                                fill="none"
                              />
                            )}
                          </Show>
                        )}
                      </For>
                    )}
                  </For>
                </svg>
                <For each={map().nodes}>
                  {(node) => (
                    <button
                      type="button"
                      title={node.task.title}
                      aria-label={
                        'Go to task ' + (node.index + 1) + ' ' + node.task.title
                      }
                      data-state={
                        node.task.accepted
                          ? 'accepted'
                          : node.task.session
                            ? 'active'
                            : ready(node.task, current().tasks)
                              ? 'ready'
                              : 'waiting'
                      }
                      style={{
                        left: node.x - 17 + 'px',
                        top: node.y - 17 + 'px',
                      }}
                      onClick={() =>
                        document
                          .getElementById('lm-' + node.task.id)
                          ?.scrollIntoView({ block: 'nearest' })
                      }
                    >
                      {node.index + 1}
                    </button>
                  )}
                </For>
              </div>
            </div>
          </Show>
          <Show when={!agents().length}>
            <p>
              Choose or create a managed agent in <a href="/agents">Agents</a>.
              Automatic permission approval must be off.
            </p>
          </Show>
          <For
            each={current().tasks.map((t) => t.id)}
            fallback={
              <p>
                Ask for a plan. Review each assignment before starting it.
                Accept results to unlock dependent tasks.
              </p>
            }
          >
            {(id) => <TaskCard id={id} />}
          </For>
        </section>
      </div>
    </div>
  );
}

function Session(props: {
  id: string;
  owner: string;
  visible: boolean;
  accepted: boolean;
  automatic: boolean;
  accept: () => void;
  attach: (text: string) => void;
}) {
  const [live, setLive] = createSignal<ReturnType<typeof activity>>();
  const [error, setError] = createSignal('');
  const [pending, setPending] = createSignal(false);
  const [refresh, setRefresh] = createSignal(0);
  createEffect(() => {
    const manual = refresh();
    const automatic = props.automatic;
    if (!props.visible || (!automatic && !manual)) return;
    let failures = 0;
    let terminal = false;
    const ctrl = new AbortController();
    let timer: number;
    async function read() {
      try {
        if (document.hidden) return;
        const session = await throwOnErr(() => sessions.get(props.id));
        if (ctrl.signal.aborted) return;
        if (session.ownerId !== props.owner || !session.canEdit) throw Error();
        const log = await throwOnErr(() =>
          sessions.foldedLog(props.id, ctrl.signal)
        );
        if (ctrl.signal.aborted) return;
        const snapshot = activity(log);
        terminal = snapshot.terminal;
        failures = 0;
        setLive(snapshot);
        setError('');
      } catch {
        if (!ctrl.signal.aborted) {
          setLive(undefined);
          failures++;
          setError('Session unavailable. Check Agents.');
        }
      } finally {
        if (automatic && !terminal && failures < 4 && !ctrl.signal.aborted)
          timer = window.setTimeout(
            () => fireAndForget(read(), 'orchestrator.status'),
            6000 * 2 ** failures
          );
      }
    }
    fireAndForget(read(), 'orchestrator.status');
    onCleanup(() => {
      ctrl.abort();
      clearTimeout(timer);
    });
  });
  async function answer(id: string, decision: 'approve' | 'deny') {
    if (pending() || !live()?.approvals.some((a) => a.approvalId === id))
      return;
    setPending(true);
    try {
      const result = await answerAgentSessionToolApproval(
        props.id,
        id,
        decision
      );
      if (result.isErr()) throw Error();
      setLive(undefined);
      setRefresh((v) => v + 1);
    } catch {
      setLive(undefined);
      setError('Decision unconfirmed. Refresh the session in Agents.');
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <a href={'/agents/' + props.id}>Open agent session ↗</a>
      <Show when={!props.accepted}>
        <div role="status">
          {error() ||
            live()?.status ||
            (props.automatic ? 'Connecting…' : 'Manual updates')}
        </div>
        <Show when={!props.automatic || error() || live()?.terminal}>
          <button
            type="button"
            disabled={pending()}
            onClick={() => setRefresh((v) => v + 1)}
          >
            Refresh session
          </button>
        </Show>
        <For each={live()?.approvals}>
          {(a) => (
            <div class="lm-approval">
              <b>
                {a.serverName} · {a.toolName}
              </b>
              <pre>{JSON.stringify(a.arguments, null, 2)}</pre>
              <button
                type="button"
                disabled={pending()}
                onClick={() =>
                  fireAndForget(
                    answer(a.approvalId, 'approve'),
                    'orchestrator.approve'
                  )
                }
              >
                Approve once
              </button>
              <button
                type="button"
                disabled={pending()}
                onClick={() =>
                  fireAndForget(
                    answer(a.approvalId, 'deny'),
                    'orchestrator.deny'
                  )
                }
              >
                Deny
              </button>
            </div>
          )}
        </For>
        <Show when={live()?.report}>
          {(text) => (
            <details>
              <summary>Latest response</summary>
              <pre>{text()}</pre>
              <button type="button" onClick={() => props.attach(text())}>
                Copy to chat context (up to 6,000 characters)
              </button>
            </details>
          )}
        </Show>
        <Show when={live()?.finished}>
          <button type="button" onClick={props.accept}>
            Accept result
          </button>
        </Show>
      </Show>
    </>
  );
}
