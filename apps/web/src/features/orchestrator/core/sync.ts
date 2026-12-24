import { fireAndForget } from '@core/util/fireAndForget';
import { orchestration as core } from '@queries/orchestration';
import { createSignal, onCleanup } from 'solid-js';
import type { Thread } from './plan';
import { type Template, workspace } from './workflows';

// Serialize writes. Each queued snapshot replaces only unsent edits from this client.
export function createSync(
  owner: string,
  apply: (threads: Thread[], templates: Template[]) => void,
  canReload: () => boolean
) {
  const [status, setStatus] = createSignal('Loading workspace…');
  const [error, setError] = createSignal('');
  const ctrl = new AbortController();
  let revision = -1,
    reading = false,
    running: Promise<boolean> | undefined;
  let queued: { threads: Thread[]; templates: Template[] } | undefined;
  let timer: number;
  async function read() {
    if (reading || running || queued || error() || !canReload()) return;
    reading = true;
    const before = revision;
    try {
      const response = await core.workspace(ctrl.signal, revision);
      if (
        ctrl.signal.aborted ||
        running ||
        queued ||
        before !== revision ||
        !canReload()
      )
        return;
      if (response.isErr()) throw Error();
      const data = workspace.parse(response.value);
      if (data.owner !== owner) throw Error();
      if (data.revision > revision) {
        apply(data.threads, data.templates);
        revision = data.revision;
      }
      setStatus('Synced');
    } catch {
      if (!ctrl.signal.aborted)
        setStatus(
          revision < 0
            ? 'Workspace unavailable · Retrying…'
            : 'Offline · Retrying…'
        );
    } finally {
      reading = false;
    }
  }
  async function drain() {
    try {
      while (queued && !ctrl.signal.aborted) {
        const body = JSON.stringify({ ...queued, revision, owner });
        if (new TextEncoder().encode(body).length > 4194304)
          throw Error('size');
        queued = undefined;
        const response = await core.saveWorkspace(body, ctrl.signal);
        if (response.isErr() || response.value.revision !== revision + 1)
          throw Error();
        revision = response.value.revision;
      }
      setStatus('Synced');
      return !ctrl.signal.aborted;
    } catch {
      setError(
        'Save failed or another tab changed this workspace. Copy unsaved edits and reload before launching work.'
      );
      setStatus('Unsaved');
      return false;
    }
  }
  async function send() {
    try {
      return await drain();
    } finally {
      running = undefined;
      if (queued && !error()) schedule();
    }
  }
  function flush() {
    clearTimeout(timer);
    if (revision < 0 || error() || ctrl.signal.aborted)
      return Promise.resolve(false);
    if (!running) running = send();
    return running;
  }
  function schedule() {
    clearTimeout(timer);
    timer = window.setTimeout(
      () => fireAndForget(flush(), 'orchestration.save'),
      300
    );
  }
  function save(threads: Thread[], templates: Template[]) {
    if (revision < 0 || error()) return;
    setStatus('Saving…');
    queued = { threads, templates };
    schedule();
  }
  function refresh() {
    if (!document.hidden) fireAndForget(read(), 'orchestration.sync');
  }
  function guard(e: BeforeUnloadEvent) {
    if (running || queued || error()) {
      e.preventDefault();
      e.returnValue = true;
    }
  }
  const poll = window.setInterval(refresh, 15000);
  window.addEventListener('focus', refresh);
  window.addEventListener('beforeunload', guard);
  onCleanup(() => {
    ctrl.abort();
    clearTimeout(timer);
    clearInterval(poll);
    window.removeEventListener('focus', refresh);
    window.removeEventListener('beforeunload', guard);
  });
  return { save, flush, refresh, status, error };
}
