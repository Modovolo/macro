import { v7 } from 'uuid';
import { z } from 'zod';

const task = z.object({
  title: z.string().trim().min(1).max(160),
  prompt: z.string().trim().min(1).max(6000),
  agent: z.string().max(200).default(''),
  after: z.array(z.number().int().positive()).max(5).default([]),
});
const proposal = z.object({
  answer: z.string().trim().min(1),
  tasks: z.array(task).max(6),
});
export function plan(raw: string) {
  let value: unknown;
  try {
    value = JSON.parse(
      raw
        .trim()
        .replace(/^\x60{3}(?:json)?\s*/i, '')
        .replace(/\x60{3}$/, '')
    );
  } catch {
    return { answer: raw, tasks: [] };
  }
  const parsed = proposal.safeParse(value);
  if (
    !parsed.success ||
    parsed.data.tasks.some((t, i) => t.after.some((n) => n > i))
  )
    throw Error('Invalid task plan. No work started. Ask for a revised plan.');
  return parsed.data;
}
export const thread = z.object({
  id: z.uuid(),
  name: z.string().max(160).optional(),
  pinned: z.boolean().optional(),
  project: z.string().max(128).optional(),
  entry: z.string().max(128).optional(),
  notes: z.string().max(6000).optional(),
  runs: z
    .array(
      z.object({
        at: z.number(),
        ms: z.number(),
        bytes: z.number(),
        session: z.string().optional(),
        tier: z.string().nullish(),
        route_source: z.string().nullish(),
        provider: z.string().nullish(),
        model: z.string().nullish(),
        prompt_tokens: z.number().nullish(),
        completion_tokens: z.number().nullish(),
      })
    )
    .optional(),
  messages: z.array(
    z.object({
      role: z.enum(['user', 'assistant']),
      content: z.string(),
      execution: z
        .object({ model: z.string().nullish(), tier: z.string().nullish() })
        .optional(),
    })
  ),
  tasks: z.array(
    task.extend({
      id: z.uuid(),
      prompt: z.string().max(6000),
      depends: z.array(z.uuid()),
      bot: z.string(),
      started: z.number().optional(),
      events: z
        .array(
          z.object({
            at: z.string().nullish(),
            actor: z.string(),
            parts: z.string(),
            stop: z.string().optional(),
          })
        )
        .max(100)
        .optional(),
      reviewed: z.number().optional(),
      result: z.string().max(6000).optional(),
      session: z.uuid().optional(),
      accepted: z.boolean().default(false),
    })
  ),
});
export type Thread = z.infer<typeof thread>;
export type Task = Thread['tasks'][number];
export function ready(task: Task, tasks: Task[]) {
  return (
    !task.session &&
    task.depends.every((id) => tasks.some((t) => t.id === id && t.accepted))
  );
}
export function newThread(): Thread {
  return { id: crypto.randomUUID(), messages: [], tasks: [] };
}
export function addTasks(
  suggestions: ReturnType<typeof plan>['tasks'],
  agents: { id: string; name: string }[]
): Task[] {
  const tasks: Task[] = [];
  for (const entry of suggestions) {
    const matches = agents.filter((a) => a.name === entry.agent);
    tasks.push({
      ...entry,
      id: v7(),
      depends: entry.after.map((n) => tasks[n - 1].id),
      bot: matches.length === 1 ? matches[0].id : '',
      accepted: false,
    });
  }
  return tasks;
}

// Dependencies always point to earlier tasks, so one pass assigns parallel stages.
export function graph(tasks: Task[]) {
  const levels = new Map<string, number>();
  const sizes: number[] = [];
  const nodes = tasks.map((task, index) => {
    const level = Math.max(
      0,
      ...task.depends.map((id) => (levels.get(id) ?? -1) + 1)
    );
    levels.set(task.id, level);
    sizes[level] = (sizes[level] ?? 0) + 1;
    return { task, index, x: 24 + level * 74, y: 0, level };
  });
  const rows = Math.max(1, ...sizes);
  const offsets = sizes.map((size) => (rows - size) / 2);
  for (const node of nodes) {
    node.y = 24 + offsets[node.level]++ * 44;
  }
  return {
    nodes,
    height: rows * 44 + 4,
    width: Math.max(0, sizes.length - 1) * 74 + 48,
  };
}
