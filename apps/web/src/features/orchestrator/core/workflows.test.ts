import { describe, expect, it } from 'vitest';
import { addTasks, newThread, ready } from './plan';
import {
  advance,
  handoff,
  instantiate,
  queueState,
  workspace,
} from './workflows';

const task = { title: 'Inspect', prompt: 'Read only', agent: 'A', after: [] };
function sample() {
  const tasks = addTasks(
    [task, { ...task, after: [1] }],
    [{ name: 'A', id: 'a' }]
  );
  tasks[0].accepted = true;
  tasks[0].result = 'private';
  tasks[0].session = crypto.randomUUID();
  return {
    id: crypto.randomUUID(),
    name: 'Test',
    tasks,
    cadence: 'daily' as const,
    due: 100,
    pending: 200,
  };
}
describe('orchestration', () => {
  it('requires new approvals, regenerates identifiers and preserves dependencies', () => {
    const t = sample(),
      a = instantiate(t),
      b = instantiate(t);
    expect(a.tasks[0].id).not.toBe(b.tasks[0].id);
    expect(a.tasks[0].result).toBeUndefined();
    expect(a.tasks[0].session).toBeUndefined();
    expect(a.tasks[1].depends).toEqual([a.tasks[0].id]);
    expect(ready(a.tasks[1], a.tasks)).toBe(false);
    expect(queueState(a, () => undefined)).toBe('Ready');
  });
  it('coalesces missed intervals and clears one-shot schedules', () => {
    expect(advance(sample(), 86400200).due).toBe(172800100);
    expect(advance({ ...sample(), cadence: 'once' }, 201).due).toBeUndefined();
    expect(advance({ ...sample(), pending: undefined }, 201).due).toBe(100);
  });
  it('rejects oversized handoffs and invalid persisted state', () => {
    expect(handoff('a', 'b'.repeat(6000))).toBeUndefined();
    expect(handoff('a', 'b')).toContain('Reference data');
    expect(
      workspace.safeParse({
        owner: 'u',
        threads: [newThread()],
        templates: [],
        revision: -1,
      }).success
    ).toBe(false);
  });
});
