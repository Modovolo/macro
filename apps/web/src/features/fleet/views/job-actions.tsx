import { t } from '@app/lib/i18n';
import { toast } from '@core/component/Toast/Toast';
import { fireAndForget } from '@core/util/fireAndForget';
import {
  useCancelFleetJobMutation,
  useSendFleetJobMutation,
  useStartFleetJobMutation,
} from '@queries/fleet';
import type { Printer, PrintJob } from '@service-cognition/generated/schemas';
import { Button, Card, confirmDialog } from '@ui';
import { For, Show } from 'solid-js';
import { printerStateLabel } from '../components/printer-card';
import { canCancel, canSend } from '../core/print-steps';

/** What the person can do with a job now: send it, start it, or cancel it. */
export function JobActions(props: {
  job: PrintJob;
  printers: readonly Printer[];
}) {
  const send = useSendFleetJobMutation();
  const start = useStartFleetJobMutation();
  const cancel = useCancelFleetJobMutation();
  const busy = () => send.isPending || start.isPending || cancel.isPending;
  const online = () => props.printers.filter((printer) => printer.online);
  const holder = () =>
    props.job.stage === 'on_printer' ? props.job.printer : undefined;
  const failed = (error: Error) => toast.failure(error.message);

  /** Starting moves a real machine, so it always asks, naming the machine. */
  async function confirmStart(printer: { id: string; name: string }) {
    const jobId = props.job.id;
    const agreed = await confirmDialog({
      title: t('fleet.startTitle'),
      body: t('fleet.startBody', {
        printer: printer.name,
        name: props.job.name,
        material:
          props.job.request.material?.toUpperCase() ??
          t('fleet.startMaterialUnknown'),
      }),
      confirmLabel: t('fleet.start'),
      cancelLabel: t('common.cancel'),
    });
    if (!agreed) return;

    // The question named one printer; it does not cover another the job
    // was sent to while the dialog was open.
    if (props.job.id !== jobId || holder()?.id !== printer.id) {
      toast.alert(t('fleet.startMoved'));
      return;
    }
    start.mutate({ jobId }, { onError: failed });
  }

  async function confirmCancel() {
    const jobId = props.job.id;
    const agreed = await confirmDialog({
      title: t('fleet.cancelTitle'),
      body: t('fleet.cancelBody', { name: props.job.name }),
      confirmLabel: t('fleet.cancel'),
      cancelLabel: t('fleet.keep'),
      tone: 'danger',
    });
    if (agreed) cancel.mutate({ jobId }, { onError: failed });
  }

  return (
    <div class="flex flex-col gap-3">
      <Show when={holder()}>
        {(printer) => (
          <Card variant="raised">
            <Card.Header>
              <h2 class="text-sm font-semibold">
                {t('fleet.startHeading', { printer: printer().name })}
              </h2>
              <p class="text-sm text-ink-muted">
                {t('fleet.startHelp', { printer: printer().name })}
              </p>
            </Card.Header>
            <Card.Footer>
              <Button
                variant="secondary"
                disabled={busy()}
                onClick={() =>
                  fireAndForget(confirmStart(printer()), 'fleet-start')
                }
              >
                {t('fleet.start')}
              </Button>
            </Card.Footer>
          </Card>
        )}
      </Show>

      <Show when={canSend(props.job.stage) || send.isPending}>
        <Card variant="raised">
          <Card.Header>
            <h2 class="text-sm font-semibold">{t('fleet.sendHeading')}</h2>
            <p role="status" class="text-sm text-ink-muted">
              {send.isPending ? t('fleet.sending') : t('fleet.sendHelp')}
            </p>
          </Card.Header>
          <Show
            when={online().length > 0}
            fallback={
              <Card.Body class="pt-0">{t('fleet.noOnlinePrinters')}</Card.Body>
            }
          >
            <ul class="flex flex-col gap-2 p-3 pt-0">
              <For each={online()}>
                {(printer) => (
                  <li class="flex items-center justify-between gap-3">
                    <span class="min-w-0 truncate text-sm">
                      {printer.name}{' '}
                      <span class="text-ink-muted">
                        {printerStateLabel(printer)}
                      </span>
                    </span>
                    <Button
                      variant="secondary"
                      disabled={busy()}
                      aria-label={t('fleet.sendTo', { name: printer.name })}
                      onClick={() =>
                        send.mutate(
                          { jobId: props.job.id, printerId: printer.id },
                          { onError: failed }
                        )
                      }
                    >
                      {t('fleet.send')}
                    </Button>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </Card>
      </Show>

      <Show when={props.job.stage === 'printing'}>
        <p class="text-sm text-ink-muted">{t('fleet.printingHelp')}</p>
      </Show>
      <Show when={canCancel(props.job.stage)}>
        <div>
          <Button
            variant="danger-ghost"
            disabled={busy()}
            onClick={() => fireAndForget(confirmCancel(), 'fleet-cancel')}
          >
            {t('fleet.cancel')}
          </Button>
        </div>
      </Show>
    </div>
  );
}
