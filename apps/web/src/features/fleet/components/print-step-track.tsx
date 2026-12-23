import { type TranslationKey, t } from '@app/lib/i18n';
import CheckIcon from '@icon/system/regular/check.svg';
import XIcon from '@icon/system/regular/x.svg';
import { cn, Spinner } from '@ui';
import { For, Match, Switch } from 'solid-js';
import type { PrintStep, PrintStepState } from '../core/print-steps';

const STEP_LABELS: Record<PrintStep, TranslationKey> = {
  plan: 'fleet.stepPlan',
  slice: 'fleet.stepSlice',
  send: 'fleet.stepSend',
  print: 'fleet.stepPrint',
};

const STATE_LABELS: Record<PrintStepState, TranslationKey> = {
  done: 'fleet.stateDone',
  active: 'fleet.stateActive',
  waiting: 'fleet.stateWaiting',
  todo: 'fleet.stateTodo',
  failed: 'fleet.stateFailed',
  stopped: 'fleet.stateStopped',
};

function StepMark(props: { number: number; state: PrintStepState }) {
  return (
    <span
      aria-hidden="true"
      class={cn(
        'flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-medium tabular-nums',
        props.state === 'done' &&
          'border-transparent bg-success-bg text-success',
        props.state === 'active' && 'border-accent text-accent',
        props.state === 'waiting' &&
          'border-transparent bg-accent-bg text-accent',
        props.state === 'failed' && 'border-failure text-failure',
        (props.state === 'todo' || props.state === 'stopped') &&
          'border-edge text-ink-muted'
      )}
    >
      <Switch fallback={props.number}>
        <Match when={props.state === 'done'}>
          <CheckIcon class="size-3.5" />
        </Match>
        <Match when={props.state === 'active'}>
          <Spinner class="size-3.5" decorative />
        </Match>
        <Match when={props.state === 'failed' || props.state === 'stopped'}>
          <XIcon class="size-3.5" />
        </Match>
      </Switch>
    </span>
  );
}

/** Plan, slice, send, print: how far a part has come. */
export function PrintStepTrack(props: {
  steps: readonly { step: PrintStep; state: PrintStepState }[];
}) {
  return (
    <ol
      aria-label={t('fleet.progress')}
      class="grid grid-cols-2 gap-3 sm:grid-cols-4"
    >
      <For each={props.steps}>
        {(entry, index) => (
          <li class="flex min-w-0 items-center gap-2.5">
            <StepMark number={index() + 1} state={entry.state} />
            <span class="min-w-0">
              <span class="block truncate text-sm font-medium text-ink">
                {t(STEP_LABELS[entry.step])}
              </span>
              <span class="block truncate text-xs text-ink-muted">
                {t(STATE_LABELS[entry.state])}
              </span>
            </span>
          </li>
        )}
      </For>
    </ol>
  );
}
