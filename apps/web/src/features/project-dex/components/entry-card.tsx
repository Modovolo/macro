import { t } from '@app/lib/i18n';
import { Show } from 'solid-js';
import { entryNumber } from '../core/entries';
import type { DexEntry } from '../core/manifest';
import { Emblem } from './emblem';
import { formatSize } from './format';
import { TypeBadges } from './type-badges';

const BADGES = 3;

/** One numbered entry in a project's index. */
export function EntryCard(props: {
  entry: DexEntry;
  imageUrl: (src: string) => string;
  onOpen: () => void;
}) {
  const picture = () => {
    const image = props.entry.images[0];
    return image && props.imageUrl(image.thumb ?? image.src);
  };
  return (
    <button
      type="button"
      data-press-surface
      aria-label={t('projectDex.entryLabel', {
        number: entryNumber(props.entry.num),
        name: props.entry.name,
      })}
      class="flex size-full flex-col overflow-hidden rounded-xl border border-edge-muted bg-surface text-left outline-none not-touch:hover:border-edge not-touch:hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent"
      onClick={() => props.onOpen()}
    >
      <span class="relative flex aspect-4/3 w-full items-center justify-center overflow-hidden border-b border-edge-muted bg-inset">
        <Show
          when={picture()}
          fallback={<Emblem entry={props.entry} class="h-4/5" />}
        >
          {(src) => (
            <img
              src={src()}
              alt=""
              loading="lazy"
              class="size-full object-cover"
            />
          )}
        </Show>
        <span class="absolute left-2 top-2 rounded-md bg-panel px-1.5 py-0.5 font-mono text-xs tabular-nums text-ink-muted">
          {t('projectDex.number', { number: entryNumber(props.entry.num) })}
        </span>
      </span>
      <span class="flex flex-1 flex-col gap-2 p-3">
        <span class="break-words text-sm font-medium text-ink">
          {props.entry.name}
        </span>
        <TypeBadges types={props.entry.types} limit={BADGES} />
        <span class="mt-auto text-xs text-ink-muted">
          {t('projectDex.fileCount', { count: props.entry.files })} ·{' '}
          {formatSize(props.entry.bytes)}
        </span>
      </span>
    </button>
  );
}
