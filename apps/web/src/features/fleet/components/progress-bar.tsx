/** A measured 0–100 progress bar. */
export function ProgressBar(props: { label: string; percent: number }) {
  const percent = () => Math.round(Math.min(100, Math.max(0, props.percent)));
  return (
    <div class="flex items-center gap-2">
      <div
        role="progressbar"
        aria-label={props.label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent()}
        class="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-ink/10"
      >
        <div
          class="h-full rounded-full bg-accent"
          style={{ width: `${percent()}%` }}
        />
      </div>
      <span class="text-xs tabular-nums text-ink-muted">{percent()}%</span>
    </div>
  );
}
