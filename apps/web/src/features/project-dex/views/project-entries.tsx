import { SearchBar } from '@app/components/view-shell/SearchBar';
import { t } from '@app/lib/i18n';
import { Button, TagDot } from '@ui';
import { createMemo, createSignal, For, Show } from 'solid-js';
import { EntryCard } from '../components/entry-card';
import { formatDay, formatNumber, formatSize } from '../components/format';
import { typeDisplay } from '../components/kinds';
import { countTypes, filterEntries } from '../core/entries';
import type { ProjectManifest } from '../core/manifest';

/** A project's numbered entries, with search and type filters. */
export function ProjectEntries(props: {
  project: ProjectManifest;
  imageUrl: (src: string) => string;
  onOpen: (entryId: string) => void;
}) {
  const [search, setSearch] = createSignal('');
  const [types, setTypes] = createSignal<readonly string[]>([]);
  const available = createMemo(() => countTypes(props.project.entries));
  const shown = createMemo(() =>
    filterEntries(props.project.entries, search(), types())
  );
  const filtered = () => search().trim() !== '' || types().length > 0;
  const toggle = (type: string) =>
    setTypes((current) =>
      current.includes(type)
        ? current.filter((other) => other !== type)
        : [...current, type]
    );
  const clear = () => {
    setSearch('');
    setTypes([]);
  };
  const totals = (): [string, string][] => [
    [t('projectDex.entries'), formatNumber(props.project.totals.entries)],
    [t('projectDex.files'), formatNumber(props.project.totals.files)],
    [t('projectDex.size'), formatSize(props.project.totals.bytes)],
  ];

  return (
    <div class="flex flex-col gap-5">
      <header class="flex flex-wrap items-end justify-between gap-4">
        <div class="min-w-0">
          <h2 class="text-lg font-semibold">{props.project.title}</h2>
          <p class="mt-1 text-sm text-ink-muted">{props.project.tagline}</p>
        </div>
        <dl class="flex gap-6">
          <For each={totals()}>
            {([label, value]) => (
              <div>
                <dt class="text-xs text-ink-muted">{label}</dt>
                <dd class="text-sm font-medium tabular-nums">{value}</dd>
              </div>
            )}
          </For>
        </dl>
      </header>

      <div class="flex flex-col gap-3">
        <SearchBar
          label={t('projectDex.search')}
          placeholder={t('projectDex.searchPlaceholder')}
          value={search()}
          onValueChange={setSearch}
          class="w-full sm:max-w-sm"
        />
        <div
          role="group"
          aria-label={t('projectDex.filterByType')}
          class="flex flex-wrap gap-2"
        >
          <For each={available()}>
            {(item) => (
              <Button
                variant="secondary"
                size="sm"
                aria-pressed={types().includes(item.type)}
                onClick={() => toggle(item.type)}
              >
                <TagDot size="sm" fill={typeDisplay(item.type).color} />
                {typeDisplay(item.type).label}
                <span class="tabular-nums text-ink-muted">{item.count}</span>
              </Button>
            )}
          </For>
        </div>
        <div class="flex min-h-7 items-center gap-2 text-sm text-ink-muted">
          <p role="status">
            {t('projectDex.shown', {
              shown: shown().length,
              total: props.project.entries.length,
            })}
          </p>
          <Show when={filtered()}>
            <Button variant="ghost" size="sm" onClick={clear}>
              {t('projectDex.clearFilters')}
            </Button>
          </Show>
        </div>
      </div>

      <Show
        when={shown().length > 0}
        fallback={
          <p class="text-sm text-ink-muted">{t('projectDex.noMatches')}</p>
        }
      >
        <ul class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          <For each={shown()}>
            {(entry) => (
              <li>
                <EntryCard
                  entry={entry}
                  imageUrl={props.imageUrl}
                  onOpen={() => props.onOpen(entry.id)}
                />
              </li>
            )}
          </For>
        </ul>
      </Show>

      <p class="text-xs text-ink-muted">
        {t('projectDex.snapshot', {
          name: props.project.source.name,
          commit: props.project.source.commit,
          date: formatDay(props.project.generatedAt),
        })}
      </p>
    </div>
  );
}
