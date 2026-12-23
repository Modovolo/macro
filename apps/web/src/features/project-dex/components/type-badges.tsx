import { Badge, TagDot } from '@ui';
import { For, Show } from 'solid-js';
import { typeDisplay } from './kinds';

/** An entry's types; `limit` folds the rest into a count. */
export function TypeBadges(props: {
  types: readonly string[];
  limit?: number;
}) {
  const shown = () => props.types.slice(0, props.limit);
  const hidden = () => props.types.length - shown().length;
  return (
    <span class="flex flex-wrap gap-1">
      <For each={shown()}>
        {(type) => (
          <Badge variant="outline" size="xs">
            <TagDot size="sm" fill={typeDisplay(type).color} />
            {typeDisplay(type).label}
          </Badge>
        )}
      </For>
      <Show when={hidden() > 0}>
        <Badge variant="outline" size="xs">
          +{hidden()}
        </Badge>
      </Show>
    </span>
  );
}
