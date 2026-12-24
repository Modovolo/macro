import { describe, expect, it } from 'vitest';
import { activity, monitored } from './activity';
import { addTasks, graph, newThread, plan, ready, thread } from './plan';

describe('plan review', () => {
  const task = {
    title: 'Review',
    agent: 'Parts',
    prompt: 'Check inventory',
    after: [],
  };
  it('rejects dependencies on the same or later step', () => {
    expect(() =>
      plan(JSON.stringify({ answer: 'a', tasks: [{ ...task, after: [1] }] }))
    ).toThrow();
  });
  it('never accepts session ids or approval from model output', () => {
    const p = plan(
      JSON.stringify({
        answer: 'a',
        tasks: [
          { ...task, session: 'fake', accepted: true },
          { ...task, after: [1] },
        ],
      })
    );
    const tasks = addTasks(p.tasks, []);
    expect(tasks[0].session).toBeUndefined();
    expect(tasks[0].bot).toBe('');
    expect(ready(tasks[1], tasks)).toBe(false);
    tasks[0].accepted = true;
    expect(ready(tasks[1], tasks)).toBe(true);
    expect(thread.parse({ ...newThread(), tasks }).tasks).toEqual(tasks);
  });
  it('aligns parallel tasks before a join', () => {
    const tasks = addTasks([task, task, { ...task, after: [1, 2] }], []);
    const { nodes } = graph(tasks);
    expect(nodes[0].x).toBe(nodes[1].x);
    expect(nodes[0].y).toBeLessThan(nodes[1].y);
    expect(nodes[2].x).toBeGreaterThan(nodes[1].x);
    expect(nodes[2].y).toBe((nodes[0].y + nodes[1].y) / 2);
  });
  it('keeps unstructured answers read only', () =>
    expect(plan('Hello').tasks).toEqual([]));
  it('bounds automatic reads and stops after a turn ends', () => {
    const ids = Array.from({ length: 9 }, (_, i) => String(i));
    expect(monitored(ids, 0)).toEqual(ids.slice(0, 6));
    expect(new Set([0, 1, 2].flatMap((i) => monitored(ids, i)))).toEqual(
      new Set(ids)
    );
    for (const kind of ['end_turn', 'cancelled', 'refusal']) {
      expect(
        activity({
          bot: { id: 'a', name: 'A', handle: 'a' },
          messages: [{ author: { kind: 'agent' }, parts: [], stop: { kind } }],
        }).terminal
      ).toBe(true);
    }
  });
  it('keeps tool decisions pending until resolved by the server', () => {
    const log = {
      bot: { id: 'a', name: 'A', handle: 'a' },
      messages: [
        {
          author: { kind: 'agent' },
          parts: [
            { kind: 'tool_approval', status: 'pending', approvalId: 'x' },
          ],
          stop: { kind: 'end_turn' },
        },
      ],
    };
    expect(activity(log).terminal).toBe(false);
    expect(activity(log).finished).toBe(false);
    expect(activity(log).approvals).toHaveLength(1);
  });
});
