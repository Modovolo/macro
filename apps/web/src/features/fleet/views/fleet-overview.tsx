import { t } from '@app/lib/i18n';
import type {
  Printer,
  PrintJobSummary,
} from '@service-cognition/generated/schemas';
import { Card, Tabs } from '@ui';
import { createSignal, For, Show } from 'solid-js';
import { JobRow } from '../components/job-row';
import { PrinterCard } from '../components/printer-card';
import { isFinished } from '../core/print-steps';

type Shown = 'active' | 'finished';

function Empty(props: { title: string; help?: string }) {
  return (
    <div role="status" class="flex flex-col gap-1 p-4 text-sm">
      <p class="text-ink">{props.title}</p>
      <Show when={props.help}>
        <p class="text-ink-muted">{props.help}</p>
      </Show>
    </div>
  );
}

/** Every printer and job the person can see. */
export function FleetOverviewView(props: {
  printers: readonly Printer[];
  jobs: readonly PrintJobSummary[];
  onOpenJob: (jobId: string) => void;
}) {
  const [shown, setShown] = createSignal<Shown>('active');
  const active = () => props.jobs.filter((job) => !isFinished(job.stage));
  const finished = () => props.jobs.filter((job) => isFinished(job.stage));
  const jobs = () => (shown() === 'active' ? active() : finished());

  return (
    <div class="flex flex-col gap-8">
      <section aria-labelledby="fleet-printers" class="flex flex-col gap-3">
        <h2 id="fleet-printers" class="text-sm font-semibold">
          {t('fleet.printers')}
        </h2>
        <Show
          when={props.printers.length > 0}
          fallback={
            <Card>
              <Empty
                title={t('fleet.noPrinters')}
                help={t('fleet.noPrintersHelp')}
              />
            </Card>
          }
        >
          <ul class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <For each={props.printers}>
              {(printer) => (
                <li>
                  <PrinterCard printer={printer} />
                </li>
              )}
            </For>
          </ul>
        </Show>
      </section>

      <section aria-labelledby="fleet-jobs" class="flex flex-col gap-3">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <h2 id="fleet-jobs" class="text-sm font-semibold">
            {t('fleet.jobs')}
          </h2>
          <Tabs<Shown>
            aria-label={t('fleet.jobsShown')}
            size="sm"
            value={shown()}
            onChange={setShown}
            options={[
              {
                value: 'active',
                label: t('fleet.active'),
                count: active().length,
              },
              {
                value: 'finished',
                label: t('fleet.finished'),
                count: finished().length,
              },
            ]}
          />
        </div>
        <Card class="overflow-hidden">
          <Show
            when={jobs().length > 0}
            fallback={
              <Show
                when={shown() === 'active'}
                fallback={<Empty title={t('fleet.noFinishedJobs')} />}
              >
                <Empty
                  title={t('fleet.noActiveJobs')}
                  help={t('fleet.noActiveJobsHelp')}
                />
              </Show>
            }
          >
            <ul class="divide-y divide-edge-muted">
              <For each={jobs()}>
                {(job) => (
                  <li>
                    <JobRow job={job} onOpen={() => props.onOpenJob(job.id)} />
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </Card>
      </section>
    </div>
  );
}
