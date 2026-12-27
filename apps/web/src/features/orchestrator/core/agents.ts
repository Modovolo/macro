import type { AgentWithHarnessId } from '@queries/agents/agents';
import type { Connector } from '@queries/connectors';
import { z } from 'zod';

export const services = [
  {
    id: 'partfinder',
    name: 'Partfinder',
    description: 'Parts, purchase orders and delivery status.',
  },
  {
    id: 'fleet',
    name: 'Fleet',
    description: 'Printers, availability and print jobs.',
  },
  {
    id: 'govlove',
    name: 'GovLove',
    description: 'Government opportunities and solicitation briefs.',
  },
] as const;

export const directorySchema = z.array(
  z.object({
    id: z.enum(['partfinder', 'fleet']),
    url: z.url({ protocol: /^https$/ }),
    slug: z.string().regex(/^custom_mcp_[a-f0-9]{32}$/),
  })
);
export type Server = z.infer<typeof directorySchema>[number];

type Identity = Pick<AgentWithHarnessId, 'mcp'> & {
  bot: Pick<AgentWithHarnessId['bot'], 'handle' | 'owner' | 'deleted_at'>;
};

export function belongsTo(agent: Identity, teamId: string) {
  const { owner, deleted_at } = agent.bot;
  return !deleted_at && owner?.type === 'team' && owner.team_id === teamId;
}

export function pinned(agent: Identity, slug: string) {
  return (
    agent.mcp.scope === 'selected' &&
    agent.mcp.servers.length === 1 &&
    agent.mcp.servers[0]?.app_slug === slug
  );
}

// A matching handle reserves the slot even if the agent is stopped or misconfigured.
export function registered<T extends Identity>(
  all: readonly T[],
  teamId: string,
  id: string,
  server?: Server
) {
  const team = all.filter((a) => belongsTo(a, teamId));
  return (
    (server && team.find((a) => pinned(a, server.slug))) ??
    team.find((a) => a.bot.handle === id && !hasCustomScope(a.mcp))
  );
}

export function findServer<T extends Pick<Connector, 'target'>>(
  list: readonly T[],
  url: string
) {
  return list.find((c) => c.target.type === 'server' && c.target.url === url);
}

function hasCustomScope(mcp: Identity['mcp']) {
  return (
    mcp.scope === 'selected' &&
    mcp.servers.some((s) => s.app_slug.startsWith('custom_mcp_'))
  );
}

export function mayDelegate(
  agent: Pick<
    AgentWithHarnessId,
    'stopped_reason' | 'harness_id' | 'auto_accept_permissions' | 'mcp'
  > &
    Pick<Identity, 'bot'>,
  verified: (slug: string) => boolean,
  directoryEnabled: boolean
) {
  if (agent.stopped_reason || agent.harness_id || agent.auto_accept_permissions)
    return false;
  if (!hasCustomScope(agent.mcp)) {
    // A team agent occupying a service slot must have that service pinned.
    return (
      !directoryEnabled ||
      agent.bot.owner?.type !== 'team' ||
      !services.some((s) => s.id === agent.bot.handle)
    );
  }
  if (agent.mcp.scope !== 'selected') return false;
  const servers = agent.mcp.servers;
  return servers.length === 1 && verified(servers[0].app_slug);
}
