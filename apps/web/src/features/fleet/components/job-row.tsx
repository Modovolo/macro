import { t } from '@app/lib/i18n';
import type { PrintJobSummary } from '@service-cognition/generated/schemas';
import { Show } from 'solid-js';
import { formatWhen } from './format-when';
import { ProgressBar } from './progress-bar';
import { StageBadge } from './stage-badge';

/** One job in the list. */
export function JobRow(props: { job: PrintJobSummary; onOpen: () => void }) {
  const facts = () =>
    [
      props.job.material?.toUpperCase(),
      props.job.estimated_time,
      props.job.printer,
    ]
      .filter(Boolean)
      .join(' · ');
  return (
    <button
      type="button"
      data-press-surface
      class="grid w-full gap-2 px-4 py-3 text-left outline-none not-touch:hover:bg-hover focus-visible:bg-hover touch:min-h-[44px] sm:grid-cols-[minmax(0,1fr)_10rem_9rem] sm:items-center sm:gap-4"
      onClick={() => props.onOpen()}
    >
      <span class="min-w-0">
        <span class="block truncate text-sm font-medium text-ink">
          {props.job.name}
        </span>
        <span class="block truncate text-xs text-ink-muted">
          {props.job.error ?? facts()}
        </span>
      </span>
      <span class="min-w-0">
        <Show
          when={
            props.job.stage === 'printing' && props.job.print_progress != null
          }
          fallback={<StageBadge stage={props.job.stage} />}
        >
          <ProgressBar
            label={t('fleet.progressLabel', { name: props.job.name })}
            percent={props.job.print_progress ?? 0}
          />
        </Show>
      </span>
      <time
        class="text-xs text-ink-muted sm:text-right"
        datetime={props.job.updated_at}
      >
        {formatWhen(props.job.updated_at)}
      </time>
    </button>
  );
}
