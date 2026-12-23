/** Where a job can be, as the fleet reports it. */
export type PrintStage =
  | 'received'
  | 'analyzing'
  | 'planning'
  | 'slicing'
  | 'sliced'
  | 'sending'
  | 'on_printer'
  | 'printing'
  | 'complete'
  | 'failed'
  | 'cancelled'
  | 'unknown';

/** The four things that happen to a part, in order. */
export const PRINT_STEPS = ['plan', 'slice', 'send', 'print'] as const;
export type PrintStep = (typeof PRINT_STEPS)[number];

/** `waiting` is a step that needs the person before it can begin. */
export type PrintStepState =
  | 'done'
  | 'active'
  | 'waiting'
  | 'todo'
  | 'failed'
  | 'stopped';

type Position = { step: PrintStep; state: 'active' | 'waiting' };

const POSITIONS: Partial<Record<PrintStage, Position>> = {
  received: { step: 'plan', state: 'active' },
  analyzing: { step: 'plan', state: 'active' },
  planning: { step: 'plan', state: 'active' },
  slicing: { step: 'slice', state: 'active' },
  sliced: { step: 'send', state: 'waiting' },
  sending: { step: 'send', state: 'active' },
  on_printer: { step: 'print', state: 'waiting' },
  printing: { step: 'print', state: 'active' },
};

export function isFinished(stage: PrintStage): boolean {
  return stage === 'complete' || stage === 'failed' || stage === 'cancelled';
}

/** The fleet refuses to cancel a running print, which stops at the machine. */
export function canCancel(stage: PrintStage): boolean {
  return !isFinished(stage) && stage !== 'printing';
}

/** A job already on one printer can still be sent to another. */
export function canSend(stage: PrintStage): boolean {
  return stage === 'sliced' || stage === 'on_printer';
}

/**
 * How far each step got. A failed or cancelled job no longer says where it
 * was, so that comes from the last stage in its log before it ended.
 */
export function printSteps(
  stage: PrintStage,
  log: readonly { stage: PrintStage }[]
): { step: PrintStep; state: PrintStepState }[] {
  if (stage === 'complete')
    return PRINT_STEPS.map((step) => ({ step, state: 'done' }));

  const ended = stage === 'failed' || stage === 'cancelled';
  const reached = ended
    ? log.findLast((entry) => POSITIONS[entry.stage])?.stage
    : stage;
  const position = reached && POSITIONS[reached];
  if (!position) return PRINT_STEPS.map((step) => ({ step, state: 'todo' }));

  const current = PRINT_STEPS.indexOf(position.step);

  return PRINT_STEPS.map((step, index) => {
    if (index < current) return { step, state: 'done' };
    if (index > current) return { step, state: 'todo' };
    if (stage === 'failed') return { step, state: 'failed' };
    if (stage === 'cancelled') return { step, state: 'stopped' };

    return { step, state: position.state };
  });
}
