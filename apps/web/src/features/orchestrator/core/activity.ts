import type { FoldedMessage } from '@service-agent-fold/generated/types';
import type { AgentSessionFoldedLogResponse } from '@service-agent-harness/generated/schemas';

export function activity(log: AgentSessionFoldedLogResponse) {
  // Folded messages use the shared fold contract, opaque in OpenAPI.
  const messages: FoldedMessage[] = log.messages.filter(
    (m): m is FoldedMessage => Array.isArray(m.parts)
  );
  const latest = messages.at(-1);
  const approvals = messages.flatMap((m) =>
    m.parts.flatMap((p) =>
      p.kind === 'tool_approval' && p.status === 'pending' ? [p] : []
    )
  );
  const agent = latest?.author.kind === 'agent' ? latest : undefined;
  const report =
    agent?.parts
      .flatMap((p) => (p.kind === 'text' ? [p.text] : []))
      .join('\n') ?? '';
  const finished = agent?.stop?.kind === 'end_turn' && !approvals.length;
  const status = approvals.length
    ? 'Approval needed'
    : finished
      ? 'Review result'
      : (agent?.stop?.kind ?? 'Working');
  return {
    events: messages.map((m) => ({
      at: m.postedAt,
      actor: m.author.kind,
      parts: m.parts
        .map((p) => (p.kind === 'tool_approval' ? p.toolName : p.kind))
        .join(' · ')
        .slice(0, 256),
      stop: m.stop?.kind,
    })),
    approvals,
    finished,
    report,
    status,
    terminal: !!agent?.stop && !approvals.length,
  };
}

// Keep four foreground sessions live and rotate the remaining two slots.
export function monitored(ids: string[], tick: number) {
  if (ids.length <= 6) return ids;
  const tail = ids.slice(4);
  const offset = (tick * 2) % tail.length;
  return [...ids.slice(0, 4), tail[offset], tail[(offset + 1) % tail.length]];
}
