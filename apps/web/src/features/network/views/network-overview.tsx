import { t } from '@app/lib/i18n';
import type { NetworkStatus } from '@service-cognition/client';
import { createMemo, For } from 'solid-js';
import { NetworkTopology } from './network-topology';

export function NetworkOverview(props: { status: NetworkStatus }) {
  const online = () =>
    props.status.agents.filter((agent) => agent.online).length;
  // Device identifiers belong to the reporting agent, not the entire network.
  const deviceNames = createMemo(() => {
    const names = new Map<string, Map<string, string>>();
    for (const device of props.status.devices) {
      let agent = names.get(device.agent_id);
      if (!agent) {
        agent = new Map();
        names.set(device.agent_id, agent);
      }
      agent.set(device.id, device.label || device.id);
    }
    return names;
  });
  const deviceName = (agent: string, id: string) =>
    deviceNames().get(agent)?.get(id) ?? id;

  const cell = 'px-3 py-2 align-top break-all';
  const headings = 'text-left text-xs text-ink-muted bg-panel';

  return (
    <>
      <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <For
          each={[
            { label: t('network.online'), count: online() },
            {
              label: t('network.offline'),
              count: props.status.agents.length - online(),
            },
            { label: t('network.devices'), count: props.status.devices.length },
            {
              label: t('network.connections'),
              count: props.status.edges.length,
            },
          ]}
        >
          {(item) => (
            <div class="rounded-lg border border-edge p-3">
              <p class="text-sm text-ink-muted">{item.label}</p>
              <p class="text-2xl font-semibold tabular-nums">{item.count}</p>
            </div>
          )}
        </For>
      </div>
      <NetworkTopology status={props.status} />
      <section class="flex flex-col gap-3">
        <h2 class="text-base font-semibold">{t('network.agents')}</h2>
        <For
          each={props.status.agents}
          fallback={
            <p class="text-sm text-ink-muted">{t('network.noAgents')}</p>
          }
        >
          {(agent) => (
            <div class="rounded-lg border border-edge p-3 text-sm">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <h3 class="min-w-0 break-all font-medium">{agent.id}</h3>
                <span class={agent.online ? 'text-success' : 'text-ink-muted'}>
                  {agent.online ? t('network.online') : t('network.offline')}
                </span>
              </div>
              <dl class="mt-2 flex flex-wrap gap-x-6 gap-y-2 text-xs">
                <div>
                  <dt class="text-ink-muted">{t('network.lastSeen')}</dt>
                  <dd>
                    {agent.last_seen_at
                      ? new Date(agent.last_seen_at).toLocaleString()
                      : t('network.unknown')}
                  </dd>
                </div>
                <div>
                  <dt class="text-ink-muted">{t('network.devices')}</dt>
                  <dd>{agent.device_count}</dd>
                </div>
                <div>
                  <dt class="text-ink-muted">{t('network.connections')}</dt>
                  <dd>{agent.edge_count}</dd>
                </div>
              </dl>
            </div>
          )}
        </For>
      </section>
      <section class="flex flex-col gap-3">
        <h2 class="text-base font-semibold">{t('network.devices')}</h2>
        <div class="overflow-x-auto rounded-lg border border-edge">
          <table class="w-full min-w-[38rem] text-sm">
            <thead class={headings}>
              <tr>
                <For
                  each={[
                    t('network.device'),
                    t('network.ip'),
                    t('network.type'),
                    t('network.mac'),
                    t('network.agent'),
                  ]}
                >
                  {(label) => (
                    <th scope="col" class={cell}>
                      {label}
                    </th>
                  )}
                </For>
              </tr>
            </thead>
            <tbody>
              <For
                each={props.status.devices}
                fallback={
                  <tr>
                    <td colspan={5} class={cell}>
                      {t('network.noDevices')}
                    </td>
                  </tr>
                }
              >
                {(device) => (
                  <tr class="border-t border-edge">
                    <td class={cell}>{device.label || device.id}</td>
                    <td class={cell}>{device.ip || t('network.unknown')}</td>
                    <td class={cell}>
                      {device.device_type || t('network.unknown')}
                    </td>
                    <td class={cell}>{device.mac || t('network.unknown')}</td>
                    <td class={cell}>{device.agent_id}</td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
      </section>
      <section class="flex flex-col gap-3">
        <h2 class="text-base font-semibold">{t('network.connections')}</h2>
        <div class="overflow-x-auto rounded-lg border border-edge">
          <table class="w-full min-w-[28rem] text-sm">
            <thead class={headings}>
              <tr>
                <For
                  each={[
                    t('network.source'),
                    t('network.target'),
                    t('network.label'),
                    t('network.agent'),
                  ]}
                >
                  {(label) => (
                    <th scope="col" class={cell}>
                      {label}
                    </th>
                  )}
                </For>
              </tr>
            </thead>
            <tbody>
              <For
                each={props.status.edges}
                fallback={
                  <tr>
                    <td colspan={4} class={cell}>
                      {t('network.noConnections')}
                    </td>
                  </tr>
                }
              >
                {(edge) => (
                  <tr class="border-t border-edge">
                    <td class={cell}>
                      {deviceName(edge.agent_id, edge.source)}
                    </td>
                    <td class={cell}>
                      {deviceName(edge.agent_id, edge.target)}
                    </td>
                    <td class={cell}>{edge.label || t('network.unknown')}</td>
                    <td class={cell}>{edge.agent_id}</td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
