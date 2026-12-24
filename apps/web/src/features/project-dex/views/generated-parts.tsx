import { t } from '@app/lib/i18n';
import { fireAndForget } from '@core/util/fireAndForget';
import {
  getGeneratedPartFile,
  useGeneratedParts,
  usePartReview,
} from '@queries/fleet';
import { Button, Card } from '@ui';
import { createSignal, For, Show } from 'solid-js';
import { verifiedStl } from '../core/cad-printing';
import type { DexEntry, ProjectManifest } from '../core/manifest';

function PartReview(props: { meshId: string }) {
  const [question, setQuestion] = createSignal('');
  const review = usePartReview();
  return (
    <details class="break-normal text-sm">
      <summary class="cursor-pointer font-medium">
        {t('projectDex.partReview')}
      </summary>
      <form
        class="mt-3 flex flex-col items-start gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!review.isPending)
            review.mutate({
              meshId: props.meshId,
              question: question().trim(),
            });
        }}
      >
        <label class="flex w-full flex-col gap-1">
          {t('projectDex.reviewDetails')}
          <textarea
            class="rounded-md border border-edge-muted bg-panel px-3 py-2"
            rows={3}
            maxlength={4000}
            value={question()}
            disabled={review.isPending}
            onInput={(e) => setQuestion(e.currentTarget.value)}
          />
        </label>
        <p class="text-xs text-ink-muted">{t('projectDex.reviewPrivacy')}</p>
        <Button type="submit" variant="secondary" disabled={review.isPending}>
          {review.isPending
            ? t('projectDex.reviewPending')
            : t('projectDex.partReview')}
        </Button>
        <Show when={review.isError}>
          <p role="alert">{t('projectDex.reviewError')}</p>
        </Show>
        <Show when={review.data}>
          {(answer) => (
            <div role="status">
              <strong>{t('projectDex.reviewResult')}</strong>
              <p class="mt-1 whitespace-pre-wrap">{answer().advice}</p>
            </div>
          )}
        </Show>
      </form>
    </details>
  );
}

export function GeneratedParts(props: {
  project: ProjectManifest;
  entry: DexEntry;
  review: (id: string) => void;
}) {
  const [offset, page] = createSignal(0);
  const parts = useGeneratedParts(
    () => props.project.id,
    () => props.entry.id,
    offset
  );
  const [busy, setBusy] = createSignal(false);
  const [failed, setFailed] = createSignal(false);
  async function download(id: string, hash: string) {
    setBusy(true);
    setFailed(false);
    try {
      const file = await getGeneratedPartFile(id);
      const blob = await verifiedStl(file.mesh_base64, hash);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = hash + '.stl';
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      a.click();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section class="flex flex-col gap-2 text-sm">
      <div class="flex flex-wrap items-center gap-2">
        <h3 class="font-semibold">{t('projectDex.generatedParts')}</h3>
        <Button
          variant="secondary"
          disabled={parts.isFetching}
          onClick={() =>
            fireAndForget(parts.refetch(), 'refresh-generated-parts')
          }
        >
          {t('projectDex.refreshParts')}
        </Button>
      </div>
      <p class="text-xs text-ink-muted">{t('projectDex.partsHelp')}</p>
      <Show when={parts.isPending}>
        <p role="status">{t('projectDex.loading')}</p>
      </Show>
      <Show when={parts.isError}>
        <p role="alert">{t('projectDex.partsFailed')}</p>
      </Show>
      <Show when={failed()}>
        <p role="alert">{t('projectDex.downloadFailed')}</p>
      </Show>
      <Show when={parts.data?.parts.length === 0}>
        <p>{t('projectDex.emptyParts')}</p>
      </Show>
      <For each={parts.data?.parts}>
        {(part) => (
          <Card>
            <Card.Body class="flex flex-col gap-2 break-all">
              <strong>{part.filename}</strong>
              <p>
                {part.size_mm.join(' × ')} mm ·{' '}
                {new Date(part.created_at).toLocaleString()}
              </p>
              <p>
                {part.source.repository}@{part.source.commit} /{' '}
                {part.source.path}
              </p>
              <Show
                when={
                  part.source.repository !== props.project.source.name ||
                  !part.source.commit.startsWith(props.project.source.commit)
                }
              >
                <p role="status">{t('projectDex.otherRevision')}</p>
              </Show>
              <Show when={part.cut}>
                {(cut) => (
                  <p>
                    {t('projectDex.cutPlane')} · [{cut().point.join(', ')}] · [
                    {cut().normal.join(', ')}] · {cut().keep}
                  </p>
                )}
              </Show>
              <code class="text-xs">{part.mesh_id}</code>
              <code class="text-xs">SHA-256 {part.sha256}</code>
              <div class="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  disabled={busy()}
                  onClick={() =>
                    fireAndForget(
                      download(part.mesh_id, part.sha256),
                      'download-generated-part'
                    )
                  }
                >
                  {t('projectDex.downloadPart')}
                </Button>
                <Show when={part.job_id}>
                  {(id) => (
                    <Button
                      variant="secondary"
                      onClick={() => props.review(id())}
                    >
                      {t('projectDex.reviewSlice')}
                    </Button>
                  )}
                </Show>
              </div>
              <PartReview meshId={part.mesh_id} />
            </Card.Body>
          </Card>
        )}
      </For>
      <div class="flex gap-2">
        <Show when={offset() > 0}>
          <Button
            variant="secondary"
            onClick={() => page(Math.max(0, offset() - 50))}
          >
            {t('projectDex.previousParts')}
          </Button>
        </Show>
        <Show when={parts.data?.more}>
          <Button variant="secondary" onClick={() => page(offset() + 50)}>
            {t('projectDex.nextParts')}
          </Button>
        </Show>
      </div>
    </section>
  );
}
