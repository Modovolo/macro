import { t } from '@app/lib/i18n';
import { createMemo, For } from 'solid-js';
import { EMBLEM_SIZE, emblemTiles } from '../core/entries';
import type { DexEntry } from '../core/manifest';
import { KINDS } from './kinds';

const TILE = 8;
const ORIGIN = 50 - (EMBLEM_SIZE * TILE) / 2;
const RADIUS = 43;
const AROUND = 2 * Math.PI * RADIUS;
const GAP = 1.4;

/** Stands in for a picture: the ring is the entry's real mix of file kinds. */
export function Emblem(props: { entry: DexEntry; class?: string }) {
  const arcs = createMemo(() => {
    const total = props.entry.mix.reduce((sum, part) => sum + part.count, 0);
    let start = 0;

    return props.entry.mix.map((part) => {
      const length = (part.count / Math.max(total, 1)) * AROUND;
      const arc = { kind: part.cat, start, length: Math.max(length - GAP, 1) };
      start += length;
      return arc;
    });
  });

  return (
    <svg
      viewBox="0 0 100 100"
      role="img"
      aria-label={t('projectDex.emblem', { name: props.entry.name })}
      class={props.class}
    >
      <g transform="rotate(-90 50 50)" fill="none" stroke-width="4">
        <For each={arcs()}>
          {(arc) => (
            <circle
              cx="50"
              cy="50"
              r={RADIUS}
              stroke={KINDS[arc.kind].color}
              stroke-dasharray={`${arc.length} ${AROUND}`}
              stroke-dashoffset={-arc.start}
            />
          )}
        </For>
      </g>
      <For each={emblemTiles(props.entry)}>
        {(tile) => (
          <rect
            x={ORIGIN + tile.column * TILE + 0.6}
            y={ORIGIN + tile.row * TILE + 0.6}
            width={TILE - 1.2}
            height={TILE - 1.2}
            rx="1.4"
            fill={KINDS[tile.kind].color}
            opacity={tile.opacity}
          />
        )}
      </For>
    </svg>
  );
}
