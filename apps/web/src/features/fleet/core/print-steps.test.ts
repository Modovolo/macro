import { expect, it } from 'vitest';
import { canCancel, canSend, printSteps } from './print-steps';

const states = (...args: Parameters<typeof printSteps>) =>
  printSteps(...args).map((entry) => entry.state);

it('waits for the person before sending and before printing', () => {
  expect(states('sliced', [])).toEqual(['done', 'done', 'waiting', 'todo']);
  expect(states('on_printer', [])).toEqual(['done', 'done', 'done', 'waiting']);
});

it('places a failure at the step the log last reached', () => {
  const log = [
    { stage: 'received' },
    { stage: 'planning' },
    { stage: 'slicing' },
    { stage: 'failed' },
  ] as const;

  expect(states('failed', log)).toEqual(['done', 'failed', 'todo', 'todo']);
  expect(states('cancelled', log)).toEqual(['done', 'stopped', 'todo', 'todo']);
});

it('claims no progress for a failure without a log or a stage it does not know', () => {
  expect(states('failed', [])).toEqual(['todo', 'todo', 'todo', 'todo']);
  expect(states('unknown', [])).toEqual(['todo', 'todo', 'todo', 'todo']);
});

it('never offers to cancel or resend a running print', () => {
  expect(canCancel('printing')).toBe(false);
  expect(canSend('printing')).toBe(false);
  expect(canCancel('on_printer')).toBe(true);
  expect(canSend('on_printer')).toBe(true);
});
