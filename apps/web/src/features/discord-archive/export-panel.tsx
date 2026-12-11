import { type TranslationKey, t } from '@app/lib/i18n';
import { fireAndForget } from '@core/util/fireAndForget';
import { Button } from '@ui';
import { createSignal, For, onCleanup, onMount, Show } from 'solid-js';
import { DiscordExportError } from './export-fetch';
import {
  cancelDiscordExport,
  deleteDiscordConnection,
  type ExportJob,
  getDiscordConnection,
  getDiscordExport,
  getDiscordExportBatchResult,
  getLatestDiscordExport,
  releaseDiscordExportBatch,
  resumeDiscordExport,
  type StartExport,
  saveDiscordConnection,
  startDiscordExport,
} from './generated/api';

const fieldClass = 'rounded border border-edge bg-panel px-3 py-2 text-sm';
const states: Record<ExportJob['state'], TranslationKey> = {
  running: 'crm.discordExportRunning',
  completed: 'crm.discordExportReady',
  cancelled: 'crm.discordExportCancelled',
  failed: 'crm.discordExportFailed',
};
const errors: Record<string, TranslationKey> = {
  unauthorized: 'crm.discordExportUnauthorized',
  invalid: 'crm.discordExportInvalid',
  invalid_bot: 'crm.discordExportBotInvalid',
  busy: 'crm.discordExportBusy',
  rate_limited: 'crm.discordExportRateLimited',
  too_large: 'crm.discordMonthLimit',
  single_day_limit: 'crm.discordExportDayLimit',
  storage_full: 'crm.discordExportStorageFull',
  delivery_failed: 'crm.discordExportDeliveryFailed',
  export_failed: 'crm.discordExportPermissions',
  timeout: 'crm.discordExportTimeout',
  interrupted: 'crm.discordExportFailed',
  not_connected: 'crm.discordExportNotConnected',
};

export function ExportPanel(props: {
  disabled: boolean;
  onArchive: (batchId: string, raw: string) => void;
  canReleaseBatch: (batchId: string) => boolean;
  onBatchReleased: (batchId: string) => void;
}) {
  const abort = new AbortController();
  const options = { signal: abort.signal };
  const [connected, setConnected] = createSignal(false);
  const [checking, setChecking] = createSignal(true);
  const [pending, setPending] = createSignal(false);
  const [token, setToken] = createSignal('');
  const [channel, setChannel] = createSignal('');
  const [after, setAfter] = createSignal('');
  const [before, setBefore] = createSignal('');
  const [job, setJob] = createSignal<ExportJob>();
  const [error, setError] = createSignal<TranslationKey>();
  let revision = 0;
  let submitted: StartExport | undefined;
  const [loadedId, setLoadedId] = createSignal<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const active = () => job()?.state === 'running';
  const disabled = () => pending() || checking() || props.disabled;
  const showError = (reason: unknown) => {
    if (abort.signal.aborted) return;
    setError(
      reason instanceof DiscordExportError
        ? (errors[reason.code] ?? 'crm.discordExportUnavailable')
        : 'crm.discordExportUnavailable'
    );
  };
  const schedule = () => {
    clearTimeout(timer);
    if (!abort.signal.aborted)
      timer = setTimeout(() => fireAndForget(poll(), 'discord-export'), 3000);
  };
  async function poll() {
    if (abort.signal.aborted) return;
    const expectedRevision = revision;
    try {
      const current = job();
      if (!current) return;
      const next = await getDiscordExport(current.id, options);
      if (abort.signal.aborted || revision !== expectedRevision) return;
      setJob(next);
      if (next.state === 'failed' || next.state === 'cancelled')
        submitted = undefined;
      if (active()) schedule();
    } catch (reason) {
      showError(reason);
      schedule();
    }
  }
  async function preview(batchId: string) {
    const current = job();
    if (!current || disabled()) return;
    setPending(true);
    setError(undefined);
    try {
      const result = await getDiscordExportBatchResult(
        current.id,
        batchId,
        options
      );
      if (abort.signal.aborted) return;
      props.onArchive(batchId, result.archive);
      setLoadedId(batchId);
    } catch (reason) {
      showError(reason);
    } finally {
      setPending(false);
    }
  }
  async function release(batchId: string) {
    const current = job();
    if (!current || disabled()) return;
    if (
      !props.canReleaseBatch(batchId) &&
      !window.confirm(t('crm.discordExportReleaseConfirm'))
    )
      return;
    setPending(true);
    setError(undefined);
    try {
      const updated = await releaseDiscordExportBatch(
        current.id,
        batchId,
        options
      );
      if (abort.signal.aborted) return;
      setJob(updated);
      props.onBatchReleased(batchId);
      if (loadedId() === batchId) setLoadedId(undefined);
    } catch (reason) {
      showError(reason);
    } finally {
      setPending(false);
    }
  }
  async function resume() {
    const current = job();
    if (!current || disabled()) return;
    setPending(true);
    setError(undefined);
    try {
      const next = await resumeDiscordExport(current.id, options);
      if (abort.signal.aborted) return;
      setJob(next);
      await poll();
    } catch (reason) {
      showError(reason);
    } finally {
      setPending(false);
    }
  }
  async function check() {
    setChecking(true);
    setError(undefined);
    try {
      const connection = await getDiscordConnection(options);
      const latest = await getLatestDiscordExport(options);
      if (abort.signal.aborted) return;
      setConnected(connection.connected);
      setJob(latest.job ?? undefined);
      if (latest.job) await poll();
    } catch (reason) {
      showError(reason);
    } finally {
      setChecking(false);
    }
  }
  async function save() {
    if (disabled() || active()) return;
    setPending(true);
    setError(undefined);
    try {
      await saveDiscordConnection({ token: token().trim() }, options);
      if (!abort.signal.aborted) {
        setConnected(true);
        setToken('');
      }
    } catch (reason) {
      showError(reason);
      if (active()) schedule();
    } finally {
      setPending(false);
    }
  }
  async function disconnect() {
    if (disabled()) return;
    revision++;
    clearTimeout(timer);
    setPending(true);
    setError(undefined);
    try {
      await deleteDiscordConnection(options);
      if (!abort.signal.aborted) {
        setConnected(false);
        setToken('');
        clearTimeout(timer);
        if (active()) setJob(undefined);
        submitted = undefined;
      }
    } catch (reason) {
      showError(reason);
      if (active()) schedule();
    } finally {
      setPending(false);
    }
  }
  async function start() {
    if (disabled() || active() || !connected()) return;
    setPending(true);
    setError(undefined);
    const fields = {
      channelId: channel().trim(),
      after: after(),
      before: before(),
    };
    if (
      !submitted ||
      submitted.channelId !== fields.channelId ||
      submitted.after !== fields.after ||
      submitted.before !== fields.before
    ) {
      submitted = { ...fields, requestId: crypto.randomUUID() };
    }
    try {
      const next = await startDiscordExport(submitted, options);
      if (abort.signal.aborted) return;
      setJob(next);
      await poll();
    } catch (reason) {
      showError(reason);
      if (active()) schedule();
    } finally {
      setPending(false);
    }
  }
  async function cancel() {
    const current = job();
    if (!current || disabled()) return;
    revision++;
    clearTimeout(timer);
    setPending(true);
    setError(undefined);
    try {
      const result = await cancelDiscordExport(current.id, options);
      if (abort.signal.aborted) return;
      setJob(result);
      clearTimeout(timer);
      submitted = undefined;
    } catch (reason) {
      showError(reason);
      if (active()) schedule();
    } finally {
      setPending(false);
    }
  }
  onMount(() => fireAndForget(check(), 'discord-export'));
  onCleanup(() => {
    abort.abort();
    clearTimeout(timer);
    setToken('');
  });
  return (
    <section
      class="flex flex-col gap-3 border-b border-edge pb-5"
      aria-label={t('crm.discordExportTitle')}
    >
      <h2 class="text-sm font-semibold">{t('crm.discordExportTitle')}</h2>
      <p class="text-sm text-ink-muted">{t('crm.discordExportPrivate')}</p>
      <Show
        when={!checking()}
        fallback={<p role="status">{t('crm.discordBusy')}</p>}
      >
        <Show
          when={connected()}
          fallback={
            <form
              class="flex flex-wrap items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                fireAndForget(save(), 'discord-export');
              }}
            >
              <label class="flex min-w-0 flex-1 flex-col gap-1 text-sm">
                {t('crm.discordExportToken')}
                <input
                  class={fieldClass}
                  type="password"
                  autocomplete="off"
                  required
                  value={token()}
                  disabled={disabled()}
                  onInput={(event) => setToken(event.currentTarget.value)}
                />
              </label>
              <Button type="submit" disabled={disabled()}>
                {t('crm.discordExportConnect')}
              </Button>
            </form>
          }
        >
          <div class="flex flex-wrap items-center gap-3 text-sm">
            <span>{t('crm.discordExportConnected')}</span>
            <Button
              disabled={disabled()}
              onClick={() => fireAndForget(disconnect(), 'discord-export')}
            >
              {t('crm.discordExportDisconnect')}
            </Button>
          </div>
          <form
            class="flex flex-wrap items-end gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              fireAndForget(start(), 'discord-export');
            }}
          >
            <label class="flex min-w-0 flex-1 flex-col gap-1 text-sm">
              {t('crm.discordExportChannel')}
              <input
                class={fieldClass}
                required
                inputMode="numeric"
                pattern="[1-9][0-9]{0,19}"
                value={channel()}
                disabled={disabled() || active()}
                onInput={(event) => setChannel(event.currentTarget.value)}
              />
            </label>
            <label class="flex flex-col gap-1 text-sm">
              {t('crm.discordExportAfter')}
              <input
                class={fieldClass}
                required
                type="date"
                value={after()}
                disabled={disabled() || active()}
                onInput={(event) => setAfter(event.currentTarget.value)}
              />
            </label>
            <label class="flex flex-col gap-1 text-sm">
              {t('crm.discordExportBefore')}
              <input
                class={fieldClass}
                required
                type="date"
                min={after()}
                value={before()}
                disabled={disabled() || active()}
                onInput={(event) => setBefore(event.currentTarget.value)}
              />
            </label>
            <Button type="submit" disabled={disabled() || active()}>
              {t('crm.discordExportStart')}
            </Button>
          </form>
        </Show>
      </Show>
      <Show when={job()}>
        {(current) => (
          <div class="flex flex-wrap items-center gap-2 text-sm" role="status">
            <span>
              {t(states[current().state])} ·{' '}
              {
                current().batches.filter((batch) => batch.state === 'ready')
                  .length
              }
              /{current().batches.length}
            </span>
            <Show when={current().error}>
              <span>
                {t(errors[current().error ?? ''] ?? 'crm.discordExportFailed')}
              </span>
            </Show>
            <Show
              when={
                current().state === 'failed' &&
                current().error !== 'single_day_limit'
              }
            >
              <Button
                disabled={disabled()}
                onClick={() => fireAndForget(resume(), 'discord-export')}
              >
                {t('crm.discordExportResume')}
              </Button>
            </Show>
            <Show when={active()}>
              <Button
                disabled={disabled()}
                onClick={() => fireAndForget(cancel(), 'discord-export')}
              >
                {t('crm.discordExportCancel')}
              </Button>
            </Show>
            <div class="flex w-full flex-col gap-2">
              <For
                each={current().batches.filter(
                  (batch) => batch.state === 'ready'
                )}
              >
                {(batch) => (
                  <div class="flex flex-wrap items-center gap-2">
                    <span>
                      {batch.after} – {batch.before}
                    </span>
                    <Button
                      disabled={disabled()}
                      onClick={() =>
                        fireAndForget(preview(batch.id), 'discord-export')
                      }
                    >
                      {loadedId() === batch.id
                        ? t('crm.discordExportPreviewAgain')
                        : t('crm.discordExportPreviewBatch')}
                    </Button>
                    <Show
                      when={
                        loadedId() === batch.id ||
                        !props.canReleaseBatch(batch.id)
                      }
                    >
                      <Button
                        disabled={disabled()}
                        onClick={() =>
                          fireAndForget(release(batch.id), 'discord-export')
                        }
                      >
                        {t(
                          props.canReleaseBatch(batch.id)
                            ? 'crm.discordExportReleaseBatch'
                            : 'crm.discordExportDiscardBatch'
                        )}
                      </Button>
                    </Show>
                  </div>
                )}
              </For>
            </div>
          </div>
        )}
      </Show>
      <Show when={error()}>
        {(message) => (
          <div role="alert" class="text-sm">
            {t(message())}
            <Button
              disabled={disabled()}
              onClick={() => fireAndForget(check(), 'discord-export')}
            >
              {t('crm.tryAgain')}
            </Button>
          </div>
        )}
      </Show>
    </section>
  );
}
