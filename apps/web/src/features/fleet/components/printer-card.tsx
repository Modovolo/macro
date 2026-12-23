import { type TranslationKey, t } from '@app/lib/i18n';
import { Badge, Card } from '@ui';
import { Show } from 'solid-js';
import { ProgressBar } from './progress-bar';

const STATES: Record<string, TranslationKey> = {
  standby: 'fleet.printerStandby',
  printing: 'fleet.printerPrinting',
  paused: 'fleet.printerPaused',
  complete: 'fleet.printerComplete',
  error: 'fleet.printerError',
  offline: 'fleet.printerOffline',
};

export type PrinterDisplay = {
  name: string;
  online?: boolean;
  state?: string | null;
  progress?: number | null;
  filename?: string | null;
  time_remaining?: string | null;
};

/** A state's name, or the printer's own word for one not known here. */
export function printerStateLabel(printer: PrinterDisplay): string {
  const state = printer.online ? (printer.state ?? 'standby') : 'offline';
  const label = STATES[state];

  return label ? t(label) : state;
}

export function PrinterCard(props: { printer: PrinterDisplay }) {
  const busy = () =>
    props.printer.online &&
    (props.printer.state === 'printing' || props.printer.state === 'paused');
  return (
    <Card variant="raised" class="h-full">
      <Card.Header class="flex-row items-center justify-between gap-2">
        <h3 class="truncate text-sm font-medium">{props.printer.name}</h3>
        <Badge
          size="sm"
          variant={props.printer.online ? 'success' : 'outline'}
          class={props.printer.state === 'error' ? 'text-failure' : undefined}
        >
          {printerStateLabel(props.printer)}
        </Badge>
      </Card.Header>
      <Show when={busy()}>
        <Card.Body class="flex flex-col gap-1.5 pt-0">
          <Show when={props.printer.filename}>
            <p class="truncate text-xs text-ink-muted">
              {props.printer.filename}
            </p>
          </Show>
          <ProgressBar
            label={t('fleet.progressLabel', { name: props.printer.name })}
            percent={props.printer.progress ?? 0}
          />
          <Show when={props.printer.time_remaining}>
            {(time) => (
              <p class="text-xs text-ink-muted">
                {t('fleet.timeLeft', { time: time() })}
              </p>
            )}
          </Show>
        </Card.Body>
      </Show>
    </Card>
  );
}
