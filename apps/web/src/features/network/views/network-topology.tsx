import { t } from '@app/lib/i18n';
import type { NetworkStatus } from '@service-cognition/client';
import { createMemo, createSignal, For, Show } from 'solid-js';

// Device identifiers are only unique within the agent that reported them.
const deviceKey = (agent: string, id: string) => JSON.stringify([agent, id]);

export function NetworkTopology(props: { status: NetworkStatus }) {
  const [selected, setSelected] = createSignal<string>();
  let heading: HTMLHeadingElement | undefined;

  const devices = createMemo(
    () =>
      new Map(
        props.status.devices.map((device) => [
          deviceKey(device.agent_id, device.id),
          device,
        ])
      )
  );
  // String keys keep the buttons, and keyboard focus, across refreshes.
  const keys = createMemo(() => [...devices().keys()]);
  const current = () => devices().get(selected() ?? '');
  const name = (key: string) => {
    const device = devices().get(key);
    if (device) return device.label || device.id;
    const [, id] = JSON.parse(key) as [string, string];
    return id;
  };
  const connections = createMemo(() => {
    const device = current();
    if (!device) return [];
    return props.status.edges
      .filter(
        (edge) =>
          edge.agent_id === device.agent_id &&
          (edge.source === device.id || edge.target === device.id)
      )
      .map((edge) => {
        const outgoing = edge.source === device.id;
        const other = outgoing ? edge.target : edge.source;
        return {
          outgoing,
          label: edge.label,
          key: deviceKey(edge.agent_id, other),
        };
      });
  });

  const selectNeighbor = (key: string) => {
    setSelected(key);
    // The pressed button is about to be replaced.
    heading?.focus();
  };

  const button =
    'rounded-md border border-edge px-3 py-2 text-left text-sm break-all hover:bg-hover focus-visible:outline-2';

  return (
    <section class="flex flex-col gap-3" aria-label={t('network.topology')}>
      <h2 class="text-base font-semibold">{t('network.topology')}</h2>
      <div class="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <ul class="flex max-h-80 flex-col gap-1 overflow-y-auto">
          <For
            each={keys()}
            fallback={
              <li class="text-sm text-ink-muted">{t('network.noDevices')}</li>
            }
          >
            {(key) => (
              <li>
                <button
                  type="button"
                  class={`${button} w-full aria-pressed:bg-hover aria-pressed:font-semibold`}
                  aria-pressed={selected() === key}
                  onClick={() => setSelected(key)}
                >
                  {name(key)}
                  <span class="block text-xs text-ink-muted">
                    {devices().get(key)?.agent_id}
                  </span>
                </button>
              </li>
            )}
          </For>
        </ul>
        <div class="rounded-lg border border-edge p-3">
          <h3
            ref={heading}
            tabindex="-1"
            aria-live="polite"
            class="text-sm font-semibold break-all"
          >
            {current() ? name(selected() ?? '') : t('network.selectDevice')}
          </h3>
          <Show when={current()}>
            <ul class="mt-2 ml-3 flex flex-col gap-2 border-l-2 border-edge">
              <For
                each={connections()}
                fallback={
                  <li class="pl-3 text-sm text-ink-muted">
                    {t('network.noConnections')}
                  </li>
                }
              >
                {(connection) => (
                  <li class="flex flex-col items-start gap-1 pl-3">
                    <span class="text-xs text-ink-muted">
                      {connection.outgoing
                        ? `→ ${t('network.outgoing')}`
                        : `← ${t('network.incoming')}`}
                      <Show when={connection.label}>
                        {` · ${connection.label}`}
                      </Show>
                    </span>
                    <Show
                      when={devices().has(connection.key)}
                      fallback={
                        <span class="text-sm break-all">
                          {name(connection.key)}
                        </span>
                      }
                    >
                      <button
                        type="button"
                        class={button}
                        onClick={() => selectNeighbor(connection.key)}
                      >
                        {name(connection.key)}
                      </button>
                    </Show>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </div>
      </div>
    </section>
  );
}
