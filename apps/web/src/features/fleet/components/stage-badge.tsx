import { type TranslationKey, t } from '@app/lib/i18n';
import { Badge, type BadgeVariant } from '@ui';
import { isFinished, type PrintStage } from '../core/print-steps';

const LABELS: Record<PrintStage, TranslationKey> = {
  received: 'fleet.stageReceived',
  analyzing: 'fleet.stageAnalyzing',
  planning: 'fleet.stagePlanning',
  slicing: 'fleet.stageSlicing',
  sliced: 'fleet.stageSliced',
  sending: 'fleet.stageSending',
  on_printer: 'fleet.stageOnPrinter',
  printing: 'fleet.stagePrinting',
  complete: 'fleet.stageComplete',
  failed: 'fleet.stageFailed',
  cancelled: 'fleet.stageCancelled',
  unknown: 'fleet.stageUnknown',
};

function variant(stage: PrintStage): BadgeVariant {
  if (stage === 'complete' || stage === 'printing') return 'success';
  if (stage === 'sliced' || stage === 'on_printer') return 'accent';
  return isFinished(stage) ? 'outline' : 'secondary';
}

export function StageBadge(props: { stage: PrintStage }) {
  return (
    <Badge
      variant={variant(props.stage)}
      size="sm"
      class={props.stage === 'failed' ? 'text-failure' : undefined}
    >
      {t(LABELS[props.stage])}
    </Badge>
  );
}
