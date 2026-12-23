import { t } from '@app/lib/i18n';
import { TagDot } from '@ui';
import { For, Show } from 'solid-js';
import type { TreeNode } from '../core/manifest';
import { formatSize } from './format';
import { KINDS } from './kinds';

/** Few enough folders to show their contents straight away. */
const OPEN_UP_TO = 6;

function FileRow(props: { file: TreeNode }) {
  const kind = () => KINDS[props.file.c ?? 'other'];
  return (
    <div class="flex items-center gap-3 rounded-md px-2 py-1">
      <TagDot size="sm" fill={kind().color} />
      <span class="min-w-0 flex-1 break-all">{props.file.n}</span>
      <span class="hidden shrink-0 text-xs text-ink-muted sm:inline">
        {t(kind().label)}
      </span>
      <span class="w-16 shrink-0 text-right text-xs tabular-nums text-ink-muted">
        {formatSize(props.file.s ?? 0)}
      </span>
    </div>
  );
}

/** Folders and files by name and size. File contents are never published. */
export function ContentsTree(props: { node: TreeNode; nested?: boolean }) {
  const children = () => props.node.d ?? [];
  return (
    <ul
      class="flex flex-col text-sm"
      classList={{ 'ml-3 border-l border-edge-muted pl-2': props.nested }}
    >
      <For each={children()}>
        {(child) => (
          <li>
            <Show when={child.d} fallback={<FileRow file={child} />}>
              <details open={!props.nested && children().length <= OPEN_UP_TO}>
                <summary class="flex items-center gap-3 rounded-md px-2 py-1 not-touch:hover:bg-hover touch:min-h-[44px]">
                  <span class="min-w-0 flex-1 break-all font-medium">
                    {child.n}/
                  </span>
                  <span class="shrink-0 text-xs text-ink-muted">
                    {t('projectDex.fileCount', { count: child.f ?? 0 })}
                  </span>
                  <span class="w-16 shrink-0 text-right text-xs tabular-nums text-ink-muted">
                    {formatSize(child.s ?? 0)}
                  </span>
                </summary>
                <ContentsTree node={child} nested />
              </details>
            </Show>
          </li>
        )}
      </For>
    </ul>
  );
}
