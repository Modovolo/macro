import { formatLocale, t } from '@app/lib/i18n';
import type {
  Printer,
  PrintJob,
  PrintPlan,
} from '@service-cognition/generated/schemas';
import { Card } from '@ui';
import { For, type JSX, Show } from 'solid-js';
import { formatWhen } from '../components/format-when';
import { PrintStepTrack } from '../components/print-step-track';
import { ProgressBar } from '../components/progress-bar';
import { StageBadge } from '../components/stage-badge';
import { printSteps } from '../core/print-steps';
import { JobActions } from './job-actions';

function Section(props: { title: string; children: JSX.Element }) {
  return (
    <section class="flex flex-col gap-3">
      <h2 class="text-sm font-semibold">{props.title}</h2>
      {props.children}
    </section>
  );
}

function Facts(props: {
  rows: readonly [string, string | undefined | null][];
}) {
  return (
    <dl class="grid grid-cols-[minmax(7rem,auto)_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
      <For each={props.rows.filter(([, value]) => value)}>
        {([label, value]) => (
          <>
            <dt class="text-ink-muted">{label}</dt>
            <dd class="break-words text-ink">{value}</dd>
          </>
        )}
      </For>
    </dl>
  );
}

/** Setting keys are the slicer's own (`layer_height`), so only spaced out. */
function settingRows(
  settings: Record<string, string> | undefined
): [string, string][] {
  return Object.entries(settings ?? {}).map(([key, value]) => [
    key.replaceAll('_', ' '),
    value,
  ]);
}

function Plan(props: { plan: PrintPlan }) {
  const changed = () => settingRows(props.plan.changed);
  const engine = () => settingRows(props.plan.engine_settings);
  return (
    <Card>
      <Card.Body class="flex flex-col gap-5">
        <Show when={props.plan.warnings?.length}>
          <div class="flex flex-col gap-1.5">
            <h3 class="font-medium">{t('fleet.warnings')}</h3>
            <ul class="flex list-disc flex-col gap-1 pl-5 text-ink-muted">
              <For each={props.plan.warnings}>
                {(warning) => <li>{warning}</li>}
              </For>
            </ul>
          </div>
        </Show>
        <Show when={props.plan.rationale}>
          <div class="flex flex-col gap-1.5">
            <h3 class="font-medium">{t('fleet.why')}</h3>
            <p class="whitespace-pre-line text-ink-muted">
              {props.plan.rationale}
            </p>
          </div>
        </Show>
        <Show when={props.plan.orientation || changed().length}>
          <div class="flex flex-col gap-1.5">
            <h3 class="font-medium">{t('fleet.settings')}</h3>
            <Facts
              rows={[
                [
                  t('fleet.orientation'),
                  props.plan.orientation?.replaceAll('_', ' '),
                ],
                ...changed(),
              ]}
            />
          </div>
        </Show>
        <Show when={engine().length}>
          <div class="flex flex-col gap-1.5">
            <h3 class="font-medium">{t('fleet.engineSettings')}</h3>
            <Facts rows={engine()} />
          </div>
        </Show>
      </Card.Body>
    </Card>
  );
}

/** One job: how far it is, what to do next, and how it will be printed. */
export function FleetJobView(props: {
  job: PrintJob;
  printers: readonly Printer[];
  /** A project brief can review a slice without offering printer controls. */
  reviewOnly?: boolean;
}) {
  const number = (value: number) =>
    new Intl.NumberFormat(formatLocale(), { maximumFractionDigits: 1 }).format(
      value
    );
  const size = () => {
    const sides = props.job.geometry?.size_mm;
    if (!sides?.length) return undefined;

    return t('fleet.sizeValue', { size: sides.map(number).join(' × ') });
  };
  /** The step under way, when it reports how far it is. */
  const measured = () => {
    if (props.job.stage === 'slicing') return props.job.slice?.progress;
    if (props.job.stage === 'printing') return props.job.printer?.progress;
  };
  const layers = () => props.job.slice?.result?.layer_count;

  return (
    <article class="flex flex-col gap-8">
      <header class="flex flex-col gap-4">
        <div class="flex flex-wrap items-center gap-3">
          <Show
            when={props.reviewOnly}
            fallback={
              <h1 class="min-w-0 break-words text-xl font-semibold">
                {props.job.name}
              </h1>
            }
          >
            <h4 class="min-w-0 break-words text-base font-semibold">
              {props.job.name}
            </h4>
          </Show>
          <StageBadge stage={props.job.stage} />
        </div>
        <PrintStepTrack
          steps={printSteps(props.job.stage, props.job.events ?? [])}
        />
        <Show when={measured() != null}>
          <ProgressBar
            label={t('fleet.progressLabel', { name: props.job.name })}
            percent={measured() ?? 0}
          />
        </Show>
        <Show when={props.job.stage === 'printing'}>
          <Show when={props.job.printer?.time_remaining}>
            {(time) => (
              <p class="text-sm text-ink-muted">
                {t('fleet.timeLeft', { time: time() })}
              </p>
            )}
          </Show>
        </Show>
        <Show when={props.job.error}>
          <p role="alert" class="break-words text-sm text-failure">
            {props.job.error}
          </p>
        </Show>
      </header>

      <Show when={!props.reviewOnly}>
        <JobActions job={props.job} printers={props.printers} />
      </Show>

      <Section title={t('fleet.details')}>
        <Facts
          rows={[
            [t('fleet.material'), props.job.request.material?.toUpperCase()],
            [t('fleet.quality'), props.job.request.quality],
            [t('fleet.size'), size()],
            [
              t('fleet.estimatedTime'),
              props.job.slice?.result?.estimated_time_formatted,
            ],
            [t('fleet.layers'), layers() == null ? '' : number(layers() ?? 0)],
            [t('fleet.printer'), props.job.printer?.name],
            [t('fleet.context'), props.job.request.part_context],
          ]}
        />
      </Section>

      <Section title={t('fleet.plan')}>
        <Show
          when={props.job.plan}
          fallback={<p class="text-sm text-ink-muted">{t('fleet.noPlan')}</p>}
        >
          {(plan) => <Plan plan={plan()} />}
        </Show>
      </Section>

      <Section title={t('fleet.log')}>
        <ol class="flex flex-col gap-1.5 text-sm">
          <For each={[...(props.job.events ?? [])].reverse()}>
            {(event) => (
              <li class="grid gap-x-4 sm:grid-cols-[8rem_minmax(0,1fr)]">
                <time class="text-ink-muted" datetime={event.at}>
                  {formatWhen(event.at)}
                </time>
                <span class="break-words">{event.message}</span>
              </li>
            )}
          </For>
        </ol>
      </Section>
    </article>
  );
}
