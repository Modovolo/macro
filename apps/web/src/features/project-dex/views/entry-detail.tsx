import { t } from '@app/lib/i18n';
import ArrowLeftIcon from '@icon/system/regular/arrow-left.svg';
import CaretLeftIcon from '@icon/system/regular/caret-left.svg';
import CaretRightIcon from '@icon/system/regular/caret-right.svg';
import { Button, ButtonGroup, Card, cn, TagDot } from '@ui';
import { createMemo, createSignal, For, type JSX, Show } from 'solid-js';
import { ContentsTree } from '../components/contents-tree';
import { Emblem } from '../components/emblem';
import { formatDay, formatNumber, formatSize } from '../components/format';
import { KINDS } from '../components/kinds';
import { TypeBadges } from '../components/type-badges';
import { entryNumber, neighbours, statBars } from '../core/entries';
import type { DexEntry, ProjectManifest } from '../core/manifest';
import { PrintBrief } from './print-brief';

function Section(props: {
  title: string;
  note?: string;
  children: JSX.Element;
}) {
  return (
    <section class="flex flex-col gap-3">
      <div>
        <h3 class="text-sm font-semibold">{props.title}</h3>
        <Show when={props.note}>
          <p class="text-xs text-ink-muted">{props.note}</p>
        </Show>
      </div>
      {props.children}
    </section>
  );
}

function Pictures(props: {
  entry: DexEntry;
  imageUrl: (src: string) => string;
}) {
  const [index, setIndex] = createSignal(0);
  const current = () => props.entry.images[index()];
  return (
    <div class="flex flex-col gap-2">
      <Card class="overflow-hidden">
        <div class="relative flex aspect-4/3 items-center justify-center bg-inset">
          <Show
            when={current()}
            fallback={<Emblem entry={props.entry} class="h-4/5" />}
          >
            {(image) => (
              <img
                src={props.imageUrl(image().src)}
                width={image().w}
                height={image().h}
                alt={`${props.entry.name}: ${image().name}`}
                class="size-full object-contain"
              />
            )}
          </Show>
          <span class="absolute left-2 top-2 rounded-md bg-panel px-1.5 py-0.5 font-mono text-xs tabular-nums text-ink-muted">
            {t('projectDex.number', { number: entryNumber(props.entry.num) })}
          </span>
        </div>
      </Card>
      <p class="break-all text-xs text-ink-muted">
        {current()?.name ?? t('projectDex.noPicture')}
      </p>
      <Show when={props.entry.images.length > 1}>
        <ul
          aria-label={t('projectDex.pictures')}
          class="grid grid-cols-5 gap-2"
        >
          <For each={props.entry.images}>
            {(image, position) => (
              <li>
                <button
                  type="button"
                  aria-label={t('projectDex.showPicture', { name: image.name })}
                  aria-pressed={position() === index()}
                  class={cn(
                    'aspect-4/3 w-full overflow-hidden rounded-md border outline-none focus-visible:ring-2 focus-visible:ring-accent',
                    position() === index()
                      ? 'border-accent'
                      : 'border-edge-muted'
                  )}
                  onClick={() => setIndex(position())}
                >
                  <img
                    src={props.imageUrl(image.thumb ?? image.src)}
                    alt=""
                    loading="lazy"
                    class="size-full object-cover"
                  />
                </button>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </div>
  );
}

function Stats(props: { project: ProjectManifest; entry: DexEntry }) {
  const bars = createMemo(() => statBars(props.project.entries, props.entry));
  return (
    <dl class="flex flex-col gap-2 text-sm">
      <For each={bars()}>
        {(stat) => (
          <div class="grid grid-cols-[8rem_5rem_minmax(0,1fr)] items-center gap-3">
            <dt class="truncate text-ink-muted">{stat.label}</dt>
            <dd class="text-right tabular-nums">
              {stat.unit === 'bytes'
                ? formatSize(stat.value)
                : formatNumber(stat.value)}
            </dd>
            <span
              aria-hidden="true"
              class="h-1.5 overflow-hidden rounded-full bg-ink/10"
            >
              <span
                class="block h-full rounded-full bg-accent"
                style={{ width: `${stat.percent}%` }}
              />
            </span>
          </div>
        )}
      </For>
    </dl>
  );
}

function FileMix(props: { entry: DexEntry }) {
  return (
    <div class="flex flex-col gap-3">
      <div
        aria-hidden="true"
        class="flex h-2 gap-0.5 overflow-hidden rounded-full"
      >
        <For each={props.entry.mix}>
          {(part) => (
            <span
              style={{
                'flex-grow': part.count,
                background: KINDS[part.cat].color,
              }}
            />
          )}
        </For>
      </div>
      <ul class="flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
        <For each={props.entry.mix}>
          {(part) => (
            <li class="flex items-center gap-2">
              <TagDot size="sm" fill={KINDS[part.cat].color} />
              {t(KINDS[part.cat].label)}
              <span class="tabular-nums text-ink-muted">
                {formatNumber(part.count)} · {formatSize(part.bytes)}
              </span>
            </li>
          )}
        </For>
      </ul>
    </div>
  );
}

/** Everything known about one entry. */
export function EntryDetail(props: {
  project: ProjectManifest;
  entry: DexEntry;
  imageUrl: (src: string) => string;
  onBack: () => void;
  onOpen: (entryId: string) => void;
}) {
  const beside = () => neighbours(props.project.entries, props.entry.id);
  const path = () =>
    props.entry.path === '/' ? t('projectDex.repoRoot') : props.entry.path;
  const facts = (): { label: string; value: string }[] => {
    const commit = formatDay(props.entry.lastCommit ?? '');
    return commit
      ? [
          { label: t('projectDex.lastCommit'), value: commit },
          ...props.entry.facts,
        ]
      : props.entry.facts;
  };

  return (
    <article class="flex flex-col gap-8">
      <nav class="flex items-center justify-between gap-3">
        <Button variant="ghost" onClick={() => props.onBack()}>
          <ArrowLeftIcon class="size-4" />
          {t('projectDex.back')}
        </Button>
        <Show when={beside()}>
          {(near) => (
            <ButtonGroup>
              <For
                each={[
                  {
                    entry: near().previous,
                    label: 'projectDex.previous' as const,
                    icon: () => <CaretLeftIcon class="size-4" />,
                  },
                  {
                    entry: near().next,
                    label: 'projectDex.next' as const,
                    icon: () => <CaretRightIcon class="size-4" />,
                  },
                ]}
              >
                {(step) => (
                  <Show when={step.entry}>
                    {(entry) => (
                      <ButtonGroup.Button
                        size="icon-md"
                        aria-label={t(step.label, { name: entry().name })}
                        tooltip={t(step.label, { name: entry().name })}
                        onClick={() => props.onOpen(entry().id)}
                      >
                        {step.icon()}
                      </ButtonGroup.Button>
                    )}
                  </Show>
                )}
              </For>
            </ButtonGroup>
          )}
        </Show>
      </nav>

      <div class="grid gap-6 md:grid-cols-2">
        <Pictures entry={props.entry} imageUrl={props.imageUrl} />
        <div class="flex min-w-0 flex-col gap-4">
          <div>
            <p class="break-all font-mono text-xs text-ink-muted">
              {props.project.source.name} / {path()}
            </p>
            <h2 class="mt-1 break-words text-xl font-semibold">
              {props.entry.name}
            </h2>
          </div>
          <TypeBadges types={props.entry.types} />
          <Show
            when={props.entry.description}
            fallback={
              <p class="text-sm text-ink-muted">
                {t('projectDex.noDescription')}
              </p>
            }
          >
            <div class="flex flex-col gap-1">
              <p class="text-sm/6">{props.entry.description}</p>
              <Show when={props.entry.descriptionSource}>
                {(source) => (
                  <p class="break-all text-xs text-ink-muted">
                    {t('projectDex.source', { source: source() })}
                  </p>
                )}
              </Show>
            </div>
          </Show>
        </div>
      </div>

      <Show when={props.entry.status}>
        {(status) => (
          <Section
            title={t('projectDex.status')}
            note={
              props.entry.statusSource &&
              t('projectDex.source', { source: props.entry.statusSource })
            }
          >
            <dl class="flex flex-col gap-3 text-sm">
              <For each={status()}>
                {(row) => (
                  <div>
                    <dt class="font-medium">{row.item}</dt>
                    <dd class="text-ink-muted">
                      {row.state}
                      <Show when={row.next}>
                        {(step) => (
                          <p>{t('projectDex.nextStep', { step: step() })}</p>
                        )}
                      </Show>
                    </dd>
                  </div>
                )}
              </For>
            </dl>
          </Section>
        )}
      </Show>

      <Show when={props.entry.types.includes('CAD')}>
        <PrintBrief entry={props.entry} project={props.project} />
      </Show>

      <Section title={t('projectDex.stats')} note={t('projectDex.statsHelp')}>
        <Stats project={props.project} entry={props.entry} />
      </Section>

      <Section title={t('projectDex.fileMix')}>
        <FileMix entry={props.entry} />
      </Section>

      <Show when={facts().length > 0}>
        <Section title={t('projectDex.notes')}>
          <dl class="grid grid-cols-[minmax(8rem,auto)_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
            <For each={facts()}>
              {(fact) => (
                <>
                  <dt class="text-ink-muted">{fact.label}</dt>
                  <dd class="break-words">{fact.value}</dd>
                </>
              )}
            </For>
          </dl>
        </Section>
      </Show>

      <Section
        title={t('projectDex.contents')}
        note={`${t('projectDex.fileCount', { count: props.entry.files })} · ${formatSize(props.entry.bytes)}`}
      >
        <ContentsTree node={props.entry.tree} />
      </Section>
    </article>
  );
}
