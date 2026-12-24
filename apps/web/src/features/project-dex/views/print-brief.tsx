import { openChatWithInput } from '@app/features/chat/ChatWithAgentButton';
import { FleetJobView } from '@app/features/fleet/views/fleet-job';
import { t } from '@app/lib/i18n';
import { fireAndForget } from '@core/util/fireAndForget';
import { useFleetJobQuery } from '@queries/fleet';
import { Button, Card } from '@ui';
import { createMemo, createSignal, For, Show } from 'solid-js';
import {
  listPartFiles,
  parseFleetJobId,
  slicingDraft,
} from '../core/cad-printing';
import type { DexEntry, ProjectManifest } from '../core/manifest';

import { GeneratedParts } from './generated-parts';

function SliceResult(props: { jobId: string }) {
  const job = useFleetJobQuery(() => props.jobId);
  return (
    <>
      <Show when={job.isError}>
        <div class="flex flex-wrap items-center gap-2 text-sm">
          <p role="alert">{t('projectDex.sliceLoadFailed')}</p>
          <Button
            variant="secondary"
            onClick={() =>
              fireAndForget(job.refetch(), 'project-dex-fleet-job')
            }
          >
            {t('projectDex.retry')}
          </Button>
        </div>
      </Show>
      <Show when={job.isPending}>
        <p role="status" class="text-sm text-ink-muted">
          {t('projectDex.sliceLoading')}
        </p>
      </Show>
      <Show when={job.data}>
        {(result) => <FleetJobView job={result()} printers={[]} reviewOnly />}
      </Show>
    </>
  );
}

export function PrintBrief(props: {
  entry: DexEntry;
  project: ProjectManifest;
}) {
  const files = createMemo(() => listPartFiles(props.entry.tree));
  const [mesh, setMesh] = createSignal('');
  const [requirements, setRequirements] = createSignal('');
  const [jobInput, setJobInput] = createSignal('');
  const [jobId, setJobId] = createSignal<string>();
  const [invalidJob, setInvalidJob] = createSignal(false);
  const field =
    'w-full rounded-md border border-edge-muted bg-panel px-3 py-2 text-sm';

  return (
    <section class="flex flex-col gap-3">
      <div>
        <h3 class="text-sm font-semibold">{t('projectDex.printBrief')}</h3>
        <p class="text-xs text-ink-muted">{t('projectDex.printBriefHelp')}</p>
      </div>
      <Card>
        <Card.Body class="flex flex-col gap-4">
          <Show
            when={files().stl.length}
            fallback={
              <p class="text-sm text-ink-muted">{t('projectDex.noStl')}</p>
            }
          >
            <label class="flex flex-col gap-1 text-sm">
              {t('projectDex.stlCandidate')}
              <select
                class={field}
                value={mesh()}
                onChange={(event) => setMesh(event.currentTarget.value)}
              >
                <option value="">{t('projectDex.chooseStl')}</option>
                <For each={files().stl}>
                  {(path) => <option value={path}>{path}</option>}
                </For>
              </select>
            </label>
          </Show>
          <label class="flex flex-col gap-1 text-sm">
            {t('projectDex.partRequirements')}
            <textarea
              class={field}
              rows={3}
              maxLength={4000}
              placeholder={t('projectDex.partRequirementsHint')}
              value={requirements()}
              onInput={(event) => setRequirements(event.currentTarget.value)}
            />
          </label>
          <div>
            <Button
              variant="secondary"
              onClick={() =>
                fireAndForget(
                  openChatWithInput(
                    slicingDraft(
                      props.project,
                      props.entry,
                      mesh(),
                      requirements()
                    )
                  ),
                  'project-dex-slicing-draft'
                )
              }
            >
              {t('projectDex.draftSlice')}
            </Button>
          </div>
          <form
            class="flex flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const id = parseFleetJobId(jobInput());
              setInvalidJob(!id);
              setJobId(id);
            }}
          >
            <label class="flex flex-col gap-1 text-sm">
              {t('projectDex.sliceJobId')}
              <input
                class={field}
                value={jobInput()}
                aria-invalid={invalidJob()}
                onInput={(event) => {
                  setJobInput(event.currentTarget.value);
                  setInvalidJob(false);
                }}
              />
            </label>
            <p class="text-xs text-ink-muted">{t('projectDex.sliceJobHint')}</p>
            <Show when={invalidJob()}>
              <p role="alert" class="text-sm text-failure">
                {t('projectDex.invalidSliceJob')}
              </p>
            </Show>
            <div>
              <Button type="submit" variant="secondary">
                {t('projectDex.reviewSlice')}
              </Button>
            </div>
          </form>
        </Card.Body>
      </Card>
      <Show when={JSON.stringify([props.project.id, props.entry.id])} keyed>
        {(_key) => (
          <GeneratedParts
            project={props.project}
            entry={props.entry}
            review={(id) => {
              setInvalidJob(false);
              setJobInput(id);
              setJobId(id);
            }}
          />
        )}
      </Show>
      <Show when={jobId()} keyed>
        {(id) => <SliceResult jobId={id} />}
      </Show>
    </section>
  );
}
