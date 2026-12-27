import { useNavigate } from '@app/lib/split-router';
import { fireAndForget } from '@core/util/fireAndForget';
import { answerAgentSessionToolApproval } from '@queries/agent-session/tool-approvals';
import { useAgentsQuery } from '@queries/agents/agents';
import { useConnectors } from '@queries/connectors';
import { orchestration as core } from '@queries/orchestration';
import { useCurrentTeamQuery } from '@queries/team/teams';
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  onMount,
  Show,
} from 'solid-js';
import { createStore } from 'solid-js/store';
import { mountChat } from '../../../vendor/large-marg';
import { monitored } from './core/activity';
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
import { createSync } from './core/sync';
import {
  handoff,
  queueState,
  type Snapshot,
  type Template,
  title,
} from './core/workflows';
import { Monitor } from './monitor';
import { Artifacts, Schedules } from './panels';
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

  const [threads, setThreads] = createSignal<Thread[]>([newThread()]);
  const [templates, setTemplates] = createSignal<Template[]>([]);
  const [loaded, setLoaded] = createSignal(false);
  const current = () => threads()[0];
  const [view, setView] = createSignal('Plan');
  const [filter, setFilter] = createSignal('All');
  const [search, setSearch] = createSignal('');
  const [drawer, setDrawer] = createSignal(false);
  const [legacy, setLegacy] = createSignal(false);
  const [focus, setFocus] = createSignal('');
  const [snapshots, publish] = createStore<
    Record<string, { value?: Snapshot; error: string; refresh: number }>
  >({});
  const snapshot = (id: string) => snapshots[id]?.value;
  const state = (t: Thread) =>
    t.tasks.some((a) => a.session && !a.accepted && snapshots[a.session]?.error)
      ? 'Check session'
      : queueState(t, snapshot);
  const needs = (t: Thread) =>
    ['Approval', 'Review result', 'Ready', 'Stopped', 'Check session'].includes(
      state(t)
    );
  const due = () => templates().filter((t) => t.pending);
  const attention = () => threads().filter(needs).length + due().length;
  const visibleThreads = createMemo(() =>
    threads()
      .filter((t) => {
        const text = [
          title(t),
          t.project,
          t.entry,
          ...t.tasks.map((a) => a.title),
        ]
          .join(' ')
          .toLowerCase();
        return (
          text.includes(search().toLowerCase()) &&
          (filter() === 'All' ||
            (filter() === 'Needs me' && needs(t)) ||
            state(t) === filter())
        );
      })
      .sort(
        (a, b) =>
          Number(!!b.pinned) - Number(!!a.pinned) ||
          Number(needs(b)) - Number(needs(a))
      )
  );
  const [launching, setLaunching] = createSignal('');
  const [tick, setTick] = createSignal(0);
  const [priority, prioritize] = createSignal('');
  createEffect(() => {
    if (!props.visible) return;
    sync.refresh();
    const timer = window.setInterval(() => setTick((n) => n + 1), 15000);
    onCleanup(() => clearInterval(timer));
  });
  const sessionIds = createMemo(() => {
    const ids = Array.from(
      new Set(
        threads().flatMap((t) =>
          t.tasks
            .flatMap((a) =>
              a.session &&
              !a.accepted &&
              launching() !== a.session &&
              !snapshot(a.session)?.terminal
                ? [a.session]
                : []
            )
            .reverse()
        )
      )
    );
    const first = priority();
    if (ids.includes(first)) ids.unshift(...ids.splice(ids.indexOf(first), 1));
    return monitored(ids, tick());
  });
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
  const team = useCurrentTeamQuery(() => props.visible && view() === 'Agents');
  const activeAgents = createMemo(() =>
    (roster.data ?? []).filter((a) => !a.stopped_reason && !a.bot.deleted_at)
  );
  const teamAgents = createMemo(() =>
    activeAgents().filter(
      ({ bot }) =>
        bot.owner?.type === 'team' && bot.owner.team_id === team.data?.team.id
    )
  );
  const agents = createMemo(() =>
    activeAgents().filter((a) => !a.harness_id && !a.auto_accept_permissions)
  );
  const options = () =>
    agents().map((a) => ({ name: a.bot.name, id: a.bot.id }));

  const [notice, setNotice] = createSignal('');
  let root!: HTMLDivElement;
  let chat: ReturnType<typeof mountChat>;
  let disposed = false;

  const locked = () => busy() || !!launching() || !loaded() || !!sync.error();
  const sync = createSync(
    props.owner,
    (records, items) => {
      const first =
        records.find((t) => t.id === current().id) ?? records[0] ?? newThread();
      const reload =
        first.id !== current().id ||
        JSON.stringify(first.messages) !== JSON.stringify(current().messages);
      setThreads([first, ...records.filter((t) => t.id !== first.id)]);
      setTemplates(items);
      if (reload) {
        setContext('');
        setSelected([]);
        chat.load({ messages: first.messages });
      }
      setLoaded(true);
    },
    () => !busy() && !launching() && props.visible
  );
  function save(next: Thread[]) {
    if (disposed) return;
    setThreads(next);
    sync.save(next, templates());
  }
  function saveTemplates(next: Template[]) {
    setTemplates(next);
    sync.save(threads(), next);
  }
  function importLocal() {
    try {
      const records = thread
        .array()
        .parse(JSON.parse(localStorage.getItem(storage) ?? '[]'));
      const ids = new Set(threads().map((t) => t.id));
      save([...threads(), ...records.filter((t) => !ids.has(t.id))]);
      setLegacy(false);
    } catch {
      setNotice('Could not read older conversations.');
    }
  }
  function refresh(id: string) {
    prioritize(id);
    publish(id, {
      refresh: (snapshots[id]?.refresh ?? 0) + 1,
      value: undefined,
      error: '',
    });
  }
  function inspect(id: string) {
    prioritize(id);
    setFocus(id);
    setPanel(true);
    setView('Plan');
    requestAnimationFrame(() =>
      document.getElementById('lm-' + id)?.scrollIntoView({ block: 'nearest' })
    );
  }
  function attach(text: string) {
    if (context() && !window.confirm('Replace the next message context?'))
      return;
    setContext(text.slice(0, 6000));
    setPanel(false);
  }
  function Handoff(p: { text: string }) {
    const [target, setTarget] = createSignal('');
    return (
      <>
        <button type="button" onClick={() => attach(p.text)}>
          Use in chat context
        </button>
        <select
          aria-label="Handoff destination"
          onChange={(e) => setTarget(e.currentTarget.value)}
          value={target()}
        >
          <option value="">Choose a draft task</option>
          <For each={current().tasks.filter((t) => !t.session)}>
            {(a) => <option value={a.id}>{a.title}</option>}
          </For>
        </select>
        <button
          type="button"
          disabled={!target() || locked()}
          onClick={() => {
            const task = current().tasks.find(
              (t) => t.id === target() && !t.session
            );
            if (!task) return;
            const prompt = handoff(task.prompt, p.text);
            if (!prompt) {
              setNotice(
                'Handoff exceeds 6,000 characters. Shorten the draft first.'
              );
              return;
            }
            update(task.id, { prompt });
            inspect(task.id);
          }}
        >
          Append to draft
        </button>
      </>
    );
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
    if (locked()) return;
    prioritize('');
    setDrawer(false);
    setFocus('');
    setView('Plan');
    const others = threads().filter(
      (t) =>
        t.id !== next.id &&
        (!remove || t.id !== current().id) &&
        (t.messages.length ||
          t.tasks.length ||
          t.notes ||
          t.name ||
          t.project ||
          t.pinned)
    );
    save([next, ...others]);
    setContext('');
    setSelected([]);
    setNotice('');
    setPanel(!!next.tasks.length);
    chat.load({ messages: next.messages });
  }
  async function launch(task: Task) {
    if (
      locked() ||
      !ready(task, current().tasks) ||
      !task.prompt.trim() ||
      !agents().some((a) => a.bot.id === task.bot)
    )
      return;
    const id = task.id;
    setLaunching(id);
    setNotice('');
    // Persist the caller-assigned ID before sending. An ambiguous network failure must never dispatch twice.
    update(task.id, { session: id, started: Date.now() });
    if (!(await sync.flush()) || disposed) {
      update(task.id, { session: undefined, started: undefined });
      setLaunching('');
      return;
    }
    try {
      await core.launch(id, task.bot, task.prompt);
    } catch {
      if (!disposed)
        setNotice(
          'Launch unconfirmed. Check the linked session in Agents before creating another task.'
        );
    } finally {
      setLaunching('');
    }
  }
  function planningContext(
    history: readonly { role: string; content: string }[],
    rosterSnapshot: ReturnType<typeof options>
  ) {
    const names = apps()
      .filter((a) => selected().includes(a.key))
      .map((a) => a.name);

    return {
      history: history
        .slice(-6)
        .map((m) => ({ ...m, content: m.content.slice(0, 2000) })),
      agents: rosterSnapshot.map((a) => a.name),
      connectedApps: names,
      context: context(),
      pinnedNotes: current().notes,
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
    };
  }
  const timeline = createMemo(() => {
    const rows: { at: number; id?: string; label: string }[] = (
      current().runs ?? []
    ).map((r) => ({
      at: r.at,
      label: 'Core · Plan received · ' + r.ms + ' ms',
    }));
    for (const task of current().tasks) {
      const id = task.id;
      if (task.started)
        rows.push({
          at: task.started,
          id,
          label: task.title + ' · Launch requested',
        });
      if (task.session)
        for (const e of task.events ?? snapshot(task.session)?.events ?? [])
          rows.push({
            at: e.at ? Date.parse(e.at) : 0,
            id,
            label:
              task.title +
              ' · ' +
              e.actor +
              ' · ' +
              e.parts +
              ' ' +
              (e.stop ?? ''),
          });
      if (task.reviewed)
        rows.push({ at: task.reviewed, id, label: task.title + ' · Accepted' });
    }
    return rows.sort((a, b) => (b.at || Infinity) - (a.at || Infinity));
  });
  onMount(() => {
    chat = mountChat(root, {
      title: 'Large Marg',
      features: { game: false },
      messages: current().messages,
      greeting: 'What should we coordinate?',
      placeholder: 'Ask a question or describe a goal…',
      onNew: () => {
        if (locked()) chat.load({ messages: current().messages });
        else switchTo(newThread());
      },
      onBusy: setBusy,
      async *transport({ message, history, signal }) {
        if (!loaded() || sync.error() || launching())
          throw Error('Wait for workspace sync.');
        const rosterSnapshot = options();
        const submittedContext = context();
        const payload = JSON.stringify({
          ...planningContext(history, rosterSnapshot),
          message,
        });
        if (new TextEncoder().encode(payload).length > 48000)
          throw Error('Shorten the context or start a new conversation.');
        const start = performance.now();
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
          runs: [
            ...(current().runs ?? []),
            {
              at: Date.now(),
              ms: Math.round(performance.now() - start),
              bytes: new TextEncoder().encode(payload).length,
              session: response.value.session,
              tier: response.value.tier,
              route_source: response.value.route_source,
              provider: response.value.provider,
              model: response.value.model,
              prompt_tokens: response.value.prompt_tokens,
              completion_tokens: response.value.completion_tokens,
            },
          ],
          messages: [
            ...current().messages,
            { role: 'user', content: message },
            { role: 'assistant', content: result.answer },
          ],
          tasks: [...current().tasks, ...additions],
        });
        if (context() === submittedContext) setContext('');
        if (additions.length) {
          setView('Plan');
          setPanel(true);
        }
        yield { type: 'done' };
      },
    });
    try {
      setLegacy(!!localStorage.getItem(storage));
    } catch {
      setLegacy(false);
    }
    sync.refresh();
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
      <article
        class="lm-task"
        data-selected={focus() === p.id}
        id={'lm-' + p.id}
      >
        <div class="lm-line">
          <b>
            {position(p.id)} · {task().title}
          </b>
          <span>
            {task().accepted
              ? 'Accepted'
              : task().session
                ? (snapshot(task().session ?? '')?.status ?? 'Delegated')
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
        <details open={editing() || focus() === p.id}>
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
              live={snapshot(id)}
              error={snapshots[id]?.error ?? ''}
              refresh={() => refresh(id)}
              accept={() => {
                const a = snapshot(id);
                if (a?.finished)
                  update(p.id, {
                    accepted: true,
                    reviewed: Date.now(),
                    result: a.report.slice(0, 6000),
                    events: a.events.slice(-100),
                  });
              }}
              attach={attach}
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
      <Show when={props.visible}>
        <For each={sessionIds()}>
          {(id) => (
            <Monitor
              id={id}
              owner={props.owner}
              refresh={snapshots[id]?.refresh ?? 0}
              publish={(value, error) =>
                publish(id, {
                  value,
                  error,
                  refresh: snapshots[id]?.refresh ?? 0,
                })
              }
            />
          )}
        </For>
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
        <button
          type="button"
          class="lm-inbox"
          onClick={() => {
            setDrawer(true);
            setFilter('Needs me');
            setSearch('');
          }}
        >
          Needs me · {attention()}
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
        <button
          type="button"
          class="lm-menu"
          onClick={() => {
            setDrawer((v) => !v);
            setFilter('All');
          }}
        >
          Queue
        </button>
        <select
          aria-label="Conversation"
          disabled={locked()}
          value={current().id}
          onChange={(e) => {
            const next = threads().find((t) => t.id === e.currentTarget.value);
            if (next) switchTo(next);
          }}
        >
          <For each={threads()}>
            {(t) => <option value={t.id}>{title(t)}</option>}
          </For>
        </select>
        <button
          type="button"
          disabled={locked()}
          onClick={() => {
            if (
              window.confirm(
                'Remove this conversation from your Macro account? Agent sessions will continue in Agents.'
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
      <Show when={sync.error() || notice()}>
        <div role="alert">{sync.error() || notice()}</div>
      </Show>
      <Show when={!loaded()}>
        <p role="status">{sync.status()}</p>
      </Show>
      <div
        class="lm-body"
        data-panel={panel()}
        data-drawer={drawer()}
        inert={!loaded()}
      >
        <aside class="lm-queue">
          <div class="lm-line">
            <strong>Work queue</strong>
            <button
              type="button"
              disabled={locked()}
              onClick={() => switchTo(newThread())}
            >
              + New
            </button>
          </div>
          <small>{sync.status()}</small>
          <Show when={legacy()}>
            <button type="button" disabled={locked()} onClick={importLocal}>
              Import browser chats to Macro
            </button>
          </Show>
          <input
            type="search"
            aria-label="Search workflows"
            placeholder="Find a workflow"
            value={search()}
            onInput={(e) => setSearch(e.currentTarget.value)}
          />
          <select
            aria-label="Queue filter"
            value={filter()}
            onChange={(e) => setFilter(e.currentTarget.value)}
          >
            <For
              each={[
                'All',
                'Needs me',
                'Running',
                'Ready',
                'Approval',
                'Review result',
                'Stopped',
                'Waiting',
                'Complete',
                'Chat',
                'Check session',
              ]}
            >
              {(f) => <option>{f}</option>}
            </For>
          </select>
          <For each={due()}>
            {(t) => (
              <button
                type="button"
                class="lm-due"
                onClick={() => {
                  setView('Schedules');
                  setPanel(true);
                  setDrawer(false);
                }}
              >
                Due · {t.name}
              </button>
            )}
          </For>
          <For
            each={visibleThreads()}
            fallback={<small>No matching conversations</small>}
          >
            {(t) => (
              <button
                type="button"
                class="lm-item"
                disabled={locked()}
                aria-pressed={current().id === t.id}
                onClick={() => {
                  if (t.id !== current().id) switchTo(t);
                  setDrawer(false);
                  setPanel(true);
                  setView('Plan');
                }}
              >
                <small data-action={needs(t)}>
                  {t.pinned ? '★ ' : ''}
                  {state(t)}
                </small>
                {title(t)}
                <small>
                  {t.project ? t.project + ' / ' + t.entry + ' · ' : ''}
                  {t.tasks.length} tasks
                </small>
              </button>
            )}
          </For>
        </aside>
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
            {sync.status()} · Macro account. Core sends your message, recent
            chat, agent names, task titles and status, selected app names and
            added context to its provider.
          </small>
        </div>
        <section class="lm-board" aria-label="Workflow inspector">
          <nav class="lm-tabs">
            <For
              each={[
                'Plan',
                'Agents',
                'Activity',
                'Results',
                'Context',
                'Schedules',
              ]}
            >
              {(v) => (
                <button
                  type="button"
                  aria-pressed={view() === v}
                  onClick={() => setView(v)}
                >
                  {v}
                </button>
              )}
            </For>
          </nav>
          <Show when={view() === 'Agents'}>
            <Show
              when={!team.isError && !roster.isError}
              fallback={
                <p role="alert">
                  Could not load team agents.{' '}
                  <button
                    type="button"
                    onClick={() => {
                      fireAndForget(team.refetch(), 'orchestrator.team');
                      fireAndForget(roster.refetch(), 'orchestrator.agents');
                    }}
                  >
                    Retry
                  </button>
                </p>
              }
            >
              <Show
                when={!team.isPending && !roster.isPending}
                fallback={<p>Loading agents…</p>}
              >
                <div class="lm-line">
                  <strong>{team.data?.team.name ?? 'Team'} agents</strong>
                  <span>{teamAgents().length}</span>
                </div>
                <ul class="lm-agents">
                  <For
                    each={teamAgents()}
                    fallback={<li>No active team agents available.</li>}
                  >
                    {(agent) => (
                      <li>
                        <strong>{agent.bot.name}</strong>
                        <small>@{agent.bot.handle}</small>
                        <Show when={agent.bot.description}>
                          <p>{agent.bot.description}</p>
                        </Show>
                        <Show
                          when={agents().includes(agent)}
                          fallback={<small>Delegation unavailable</small>}
                        >
                          <small class="lm-eligible">
                            Available for delegation
                          </small>
                        </Show>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
            </Show>
          </Show>
          <Show when={view() === 'Plan'}>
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
                                    start().task.accepted
                                      ? '#77ead9'
                                      : '#788cac'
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
                          'Go to task ' +
                          (node.index + 1) +
                          ' ' +
                          node.task.title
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
                        onClick={() => inspect(node.task.id)}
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
                Choose or create a managed agent in <a href="/agents">Agents</a>
                . Automatic permission approval must be off.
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
          </Show>
          <Show when={view() === 'Activity'}>
            <h3>Execution timeline</h3>
            <For each={timeline()} fallback={<p>No activity yet</p>}>
              {(row) => (
                <div class="lm-event">
                  <small>
                    {row.at ? new Date(row.at).toLocaleString() : 'In progress'}
                  </small>
                  <Show when={row.id} fallback={<span>{row.label}</span>}>
                    {(id) => (
                      <button type="button" onClick={() => inspect(id())}>
                        {row.label}
                      </button>
                    )}
                  </Show>
                </div>
              )}
            </For>
          </Show>
          <Show when={view() === 'Results'}>
            <For each={current().tasks.filter((a) => a.accepted)}>
              {(a) => (
                <article class="lm-task">
                  <b>{a.title}</b>
                  <pre>{a.result || 'See agent session'}</pre>
                  <a href={'/agents/' + a.session}>Full session ↗</a>
                  <Show when={a.result}>
                    {(text) => <Handoff text={text()} />}
                  </Show>
                </article>
              )}
            </For>
            <Show when={current().id} keyed>
              {(_key) => (
                <Artifacts
                  thread={current()}
                  link={(project, entry) =>
                    change({ ...current(), project, entry })
                  }
                >
                  {(text) => <Handoff text={text} />}
                </Artifacts>
              )}
            </Show>
          </Show>
          <Show when={view() === 'Context'}>
            <h3>Conversation</h3>
            <input
              placeholder="Workflow name"
              aria-label="Workflow name"
              maxlength={160}
              value={current().name ?? ''}
              onInput={(e) =>
                change({
                  ...current(),
                  name: e.currentTarget.value || undefined,
                })
              }
            />
            <button
              type="button"
              onClick={() =>
                change({ ...current(), pinned: !current().pinned })
              }
            >
              {current().pinned ? 'Unpin' : 'Pin workflow'}
            </button>
            <h3>Pinned context</h3>
            <p>Sent with every planning request. Keep credentials out.</p>
            <textarea
              rows={4}
              aria-label="Pinned context"
              maxlength={6000}
              value={current().notes ?? ''}
              onInput={(e) =>
                change({ ...current(), notes: e.currentTarget.value })
              }
            />
            <details>
              <summary>Preview next request context</summary>
              <pre>
                {JSON.stringify(
                  planningContext(current().messages, options()),
                  null,
                  2
                )}
              </pre>
            </details>
            <h3>Large Marg Core</h3>
            <small>
              Requested model · large-marg · Up to 6 messages · 48,000 byte
              planning limit
            </small>
            <For
              each={[...(current().runs ?? [])].reverse()}
              fallback={<p>No requests recorded yet</p>}
            >
              {(r) => (
                <article class="lm-task">
                  <small>{new Date(r.at).toLocaleString()}</small>
                  <b>
                    {r.model ?? 'Model unreported'} · {r.ms} ms
                  </b>
                  <span>
                    {r.bytes} request bytes · {r.prompt_tokens ?? '—'} input /{' '}
                    {r.completion_tokens ?? '—'} output tokens
                  </span>
                  <Show when={r.tier || r.provider || r.route_source}>
                    <span>
                      Route ·{' '}
                      {[r.tier, r.provider, r.route_source]
                        .filter(Boolean)
                        .join(' / ')}
                    </span>
                  </Show>
                  <small>Core session · {r.session ?? 'Unavailable'}</small>
                </article>
              )}
            </For>
          </Show>
          <Show when={view() === 'Schedules'}>
            <Schedules
              eligible={(id) => agents().some((a) => a.bot.id === id)}
              thread={current()}
              templates={templates()}
              save={saveTemplates}
              open={switchTo}
              disabled={locked()}
            />
          </Show>
        </section>
      </div>
    </div>
  );
}

function Session(props: {
  id: string;
  owner: string;
  accepted: boolean;
  live?: Snapshot;
  error: string;
  refresh: () => void;
  accept: () => void;
  attach: (text: string) => void;
}) {
  const live = () => props.live;
  const [localError, setError] = createSignal('');
  const error = () => localError() || props.error;
  const [pending, setPending] = createSignal(false);
  function reload() {
    setError('');
    props.refresh();
  }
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
      reload();
    } catch {
      props.refresh();
      setError('Decision unconfirmed. Refresh the session in Agents.');
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <a href={'/agents/' + props.id}>Open agent session ↗</a>
      <Show when={!props.accepted}>
        <div role="status">{error() || live()?.status || 'Connecting…'}</div>
        <Show when={error() || !live() || live()?.terminal}>
          <button type="button" disabled={pending()} onClick={reload}>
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
