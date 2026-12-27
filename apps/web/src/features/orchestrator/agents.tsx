import { useOpenAgentDm } from '@app/features/agent-dms/open-agent-dm';
import { requestAgentDetail } from '@app/features/settings/agentSettingsState';
import { useHasPaidAccess } from '@core/auth/license';
import { defaultModelForPlan } from '@core/component/AI/constant';
import { ENABLE_AGENT_DMS } from '@core/constant/featureFlags';
import { useSettingsState } from '@core/constant/SettingsState';
import { fireAndForget } from '@core/util/fireAndForget';
import {
  type AgentWithHarnessId,
  useCreateAgentMutation,
} from '@queries/agents/agents';
import {
  connectConnector,
  useAddConnectorServerMutation,
  type useConnectors,
  useUpdateConnectorMutation,
} from '@queries/connectors';
import { orchestration } from '@queries/orchestration';
import { useQuery } from '@tanstack/solid-query';
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
} from 'solid-js';
import {
  belongsTo,
  directorySchema,
  findServer,
  mayDelegate,
  pinned,
  registered,
  type Server,
  services,
} from './core/agents';

const verificationLifetime = 5 * 60 * 1000;

type Connections = ReturnType<typeof useConnectors>;

export function createDirectory(
  connections: Connections,
  owner: string,
  visible: () => boolean
) {
  const directory = useQuery(() => ({
    queryKey: ['orchestrator', 'servers', owner],
    enabled: visible(),
    queryFn: async ({ signal }) => {
      const reply = await orchestration.directory(signal);
      if (reply.isErr()) throw Error('Directory unavailable');
      return directorySchema.parse(reply.value);
    },
  }));
  const servers = () => (directory.isSuccess ? directory.data : []);
  const connector = (server: Server) =>
    findServer(connections.list(), server.url);
  const connected = (server: Server) => {
    const c = connector(server);
    return (
      !connections.error() &&
      c?.status === 'connected' &&
      c.mcp &&
      !c.needsMoreAccess
    );
  };
  const [checks, setChecks] = createSignal(new Map<string, number>());
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const pending = new Map<string, AbortController>();
  function clear(slug: string) {
    pending.get(slug)?.abort();
    pending.delete(slug);
    clearTimeout(timers.get(slug));
    timers.delete(slug);
    setChecks((old) => {
      const next = new Map(old);
      next.delete(slug);
      return next;
    });
  }
  createEffect(() => {
    for (const slug of [...checks().keys(), ...pending.keys()]) {
      if (!servers().some((s) => s.slug === slug && connected(s))) clear(slug);
    }
  });
  onCleanup(() => {
    for (const request of pending.values()) request.abort();
    for (const timer of timers.values()) clearTimeout(timer);
  });
  async function verify(server: Server) {
    clear(server.slug);
    const controller = new AbortController();
    pending.set(server.slug, controller);
    const reply = await orchestration
      .verifyAgent(server.id, controller.signal)
      .finally(() => {
        if (pending.get(server.slug) === controller)
          pending.delete(server.slug);
      });
    if (
      controller.signal.aborted ||
      reply.isErr() ||
      !reply.value.verified ||
      reply.value.url !== server.url ||
      !connected(server)
    )
      throw Error('Verification failed');
    setChecks((old) => new Map(old).set(server.slug, Date.now()));
    timers.set(
      server.slug,
      setTimeout(() => clear(server.slug), verificationLifetime)
    );
  }
  function verified(slug: string) {
    const time = checks().get(slug);
    return (
      time !== undefined &&
      Date.now() - time < verificationLifetime &&
      servers().some((s) => s.slug === slug && connected(s))
    );
  }
  return {
    directory,
    servers,
    connector,
    connected,
    connections,
    verify,
    verified,
    clear,
    eligible: (agent: AgentWithHarnessId) =>
      mayDelegate(
        agent,
        verified,
        !directory.isSuccess || servers().length > 0
      ),
  };
}

export function AgentTiles(props: {
  directory: ReturnType<typeof createDirectory>;
  team: { id: string; name: string; owner_id: string };
  owner: string;
  all: AgentWithHarnessId[];
  refresh: () => Promise<AgentWithHarnessId[]>;
}) {
  const d = props.directory;
  const add = useAddConnectorServerMutation();
  const update = useUpdateConnectorMutation();
  const create = useCreateAgentMutation();
  const paid = useHasPaidAccess();
  const dm = ENABLE_AGENT_DMS ? useOpenAgentDm() : undefined;
  const { openSettings } = useSettingsState();
  const [busy, setBusy] = createSignal('');
  const [notice, setNotice] = createSignal('');
  const [problem, setProblem] = createSignal('');
  let disposed = false;
  onCleanup(() => {
    disposed = true;
  });
  const serverFor = (id: string) => d.servers().find((s) => s.id === id);
  const agentFor = (id: string) =>
    registered(props.all, props.team.id, id, serverFor(id));
  const missing = () => d.servers().filter((s) => !agentFor(s.id));
  const others = createMemo(() =>
    props.all.filter(
      (a) =>
        belongsTo(a, props.team.id) &&
        !a.stopped_reason &&
        (!d.servers().length ||
          !services.some((s) => agentFor(s.id)?.bot.id === a.bot.id))
    )
  );
  function run(key: string, action: () => Promise<void>, failure: string) {
    if (busy()) return;
    setBusy(key);
    setNotice('');
    setProblem('');
    fireAndForget(
      action()
        .catch(() => setProblem(failure))
        .finally(() => setBusy('')),
      'orchestrator.agents'
    );
  }
  async function setup() {
    if (!navigator.locks) return registerMissing();
    await navigator.locks.request(
      'orchestrator.setup.' + props.team.id,
      registerMissing
    );
  }
  async function registerMissing() {
    if (disposed) return;
    const teamId = props.team.id;
    const names: string[] = [];
    for (const server of missing()) {
      const all = await props.refresh();
      if (
        disposed ||
        props.team.id !== teamId ||
        props.team.owner_id !== props.owner
      )
        return;
      if (registered(all, teamId, server.id, server)) continue;
      const spec = services.find((s) => s.id === server.id);
      if (!spec) continue;
      await create.mutateAsync({
        name: spec.name,
        handle: spec.id,
        description: spec.description,
        instructions:
          'Use the connected ' +
          spec.name +
          ' tools for ' +
          spec.description +
          ' Report unavailable access. Ask for approval before making changes.',
        teamId,
        channelIds: [],
        channelScope: 'all',
        harness: 'in-memory',
        defaultModel: defaultModelForPlan(paid()),
        isCoding: false,
        autoAcceptPermissions: false,
        mcp: {
          scope: 'selected',
          servers: [{ app_slug: server.slug, server_name: spec.name }],
        },
      });
      names.push(spec.name);
      if (disposed) return;
    }
    await props.refresh();
    setNotice(
      names.length
        ? 'Registered ' + names.join(' and ') + '.'
        : 'Team agents already registered.'
    );
  }
  async function connect(server: Server, name: string) {
    d.clear(server.slug);
    const c = d.connector(server);
    if (!c) {
      const added = await add.mutateAsync({ name, url: server.url });
      if (added.target.type !== 'server' || added.target.url !== server.url)
        throw Error('Unexpected server');
      setNotice(
        added.status === 'connected'
          ? 'Server added. Verify your connection.'
          : 'Server added. Choose Connect to sign in.'
      );
    } else if (c.status === 'disabled') {
      await update.mutateAsync({ key: c.key, enabled: true });
    } else {
      const outcome = await connectConnector({ key: c.key });
      if (outcome === 'closed')
        setNotice('Sign-in closed. Check your connection before continuing.');
    }
    d.connections.retry();
  }
  function open(id: string) {
    if (dm) fireAndForget(dm.open(id), 'orchestrator.dm');
    else {
      requestAgentDetail(id);
      openSettings('Agents');
    }
  }
  function openButton(a: AgentWithHarnessId) {
    return (
      <button
        type="button"
        disabled={dm?.pending()}
        onClick={() => open(a.bot.id)}
      >
        Open agent
      </button>
    );
  }
  return (
    <>
      <div class="lm-line">
        <strong>{props.team.name} agents</strong>
      </div>
      <Show when={d.directory.isError || d.connections.error()}>
        <p role="alert">
          Could not load connections.{' '}
          <button
            type="button"
            onClick={() => {
              d.connections.retry();
              fireAndForget(d.directory.refetch(), 'orchestrator.directory');
            }}
          >
            Retry
          </button>
        </p>
      </Show>
      <Show when={d.directory.isPending}>
        <p>Loading connections…</p>
      </Show>
      <Show when={d.servers().length}>
        <p>
          Verify your own account before delegating. Checks last five minutes.
        </p>
      </Show>
      <Show when={missing().length}>
        <Show
          when={props.team.owner_id === props.owner}
          fallback={<p>Ask the team owner to register missing agents.</p>}
        >
          <p>
            Register{' '}
            {missing()
              .map((s) => services.find((a) => a.id === s.id)?.name)
              .join(' and ')}{' '}
            for all team channels. Each agent uses one app and prompts for
            permission.
          </p>
          <button
            class="lm-primary"
            type="button"
            disabled={!!busy()}
            onClick={() =>
              run(
                'setup',
                setup,
                'Setup interrupted. Refresh the roster and retry missing agents.'
              )
            }
          >
            {busy() === 'setup' ? 'Registering…' : 'Set up team agents'}
          </button>
        </Show>
      </Show>
      <Show when={notice()}>
        <p role="status">{notice()}</p>
      </Show>
      <Show when={problem()}>
        <p role="alert">{problem()}</p>
      </Show>
      <ul class="lm-agents">
        <Show when={d.servers().length}>
          <For each={services}>
            {(spec) => {
              const server = () => serverFor(spec.id);
              const agent = () => agentFor(spec.id);
              return (
                <li data-agent={spec.id}>
                  <strong>{spec.name}</strong>
                  <small>{spec.description}</small>
                  <Show
                    when={server()}
                    fallback={
                      <>
                        <span class="lm-pending">Setup required</span>
                        <small>
                          {spec.id === 'govlove'
                            ? 'GovLove supports Macro briefs. Agent access requires an MCP server.'
                            : 'No MCP server configured.'}
                        </small>
                        <small>Delegation unavailable</small>
                        <Show
                          when={
                            spec.id === 'govlove' &&
                            import.meta.env.VITE_ENABLE_GOVLOVE === 'true'
                          }
                        >
                          <a href="/app/govlove">Open GovLove integration</a>
                        </Show>
                      </>
                    }
                  >
                    {(s) => {
                      const c = () => d.connector(s());
                      const verified = () => d.verified(s().slug);
                      const ready = () => d.connected(s());
                      const eligible = () => {
                        const a = agent();
                        return !!a && pinned(a, s().slug) && d.eligible(a);
                      };
                      function status() {
                        if (d.connections.error())
                          return 'Connection unavailable';
                        if (!d.connections.ready()) return 'Checking…';
                        if (verified()) return 'Verified';
                        if (ready()) return 'Connected · Verify access';
                        if (c()?.status === 'disabled') return 'Disabled';
                        if (
                          c()?.needsMoreAccess ||
                          c()?.status === 'needsReauth'
                        )
                          return 'Sign in again';
                        return 'Not connected';
                      }
                      return (
                        <>
                          <small>{new URL(s().url).host}</small>
                          <span
                            classList={{
                              'lm-eligible': verified(),
                              'lm-pending': !verified(),
                            }}
                          >
                            {status()}
                          </span>
                          <small>
                            {eligible()
                              ? 'Available for delegation'
                              : 'Delegation unavailable'}
                          </small>
                          <Show when={!agent()}>
                            <small>Not registered</small>
                          </Show>
                          <Show when={agent()?.stopped_reason}>
                            <small>Agent stopped</small>
                          </Show>
                          <Show when={agent()}>
                            {(a) => (
                              <Show when={!pinned(a(), s().slug)}>
                                <small>
                                  Existing agent uses different connections.
                                  Review its settings.
                                </small>
                              </Show>
                            )}
                          </Show>
                          <div class="lm-agent-actions">
                            <Show
                              when={!ready() || problem().startsWith(spec.name)}
                            >
                              <button
                                type="button"
                                disabled={
                                  !!busy() ||
                                  !d.connections.ready() ||
                                  d.connections.error()
                                }
                                onClick={() =>
                                  run(
                                    spec.id,
                                    () => connect(s(), spec.name),
                                    'Could not connect ' +
                                      spec.name +
                                      '. Check your account in Connections.'
                                  )
                                }
                              >
                                {c()?.status === 'disabled'
                                  ? 'Enable'
                                  : ready()
                                    ? 'Reconnect'
                                    : 'Connect'}
                              </button>
                            </Show>
                            <button
                              type="button"
                              disabled={!!busy() || !ready()}
                              onClick={() =>
                                run(
                                  spec.id,
                                  () => d.verify(s()),
                                  spec.name +
                                    ' verification failed. Check access and retry.'
                                )
                              }
                            >
                              {busy() === spec.id
                                ? 'Checking…'
                                : 'Verify connection'}
                            </button>
                          </div>
                        </>
                      );
                    }}
                  </Show>
                  <Show when={agent()}>{(a) => openButton(a())}</Show>
                </li>
              );
            }}
          </For>
        </Show>
        <For each={others()}>
          {(a) => (
            <li>
              <strong>{a.bot.name}</strong>
              <small>@{a.bot.handle}</small>
              <small>{a.bot.description}</small>
              <small>
                {d.eligible(a)
                  ? 'Available for delegation'
                  : 'Delegation unavailable'}
              </small>
              {openButton(a)}
            </li>
          )}
        </For>
      </ul>
      <Show
        when={d.directory.isSuccess && !d.servers().length && !others().length}
      >
        <p>No active team agents available.</p>
      </Show>
    </>
  );
}
