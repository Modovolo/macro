import { fireAndForget } from '@core/util/fireAndForget';
import { watchAgentSessionLog } from '@queries/agent-session/log';
import { orchestration } from '@queries/orchestration';
import { createEffect, onCleanup } from 'solid-js';
import { activity } from './core/activity';
import type { Snapshot } from './core/workflows';

// Subscribe before the snapshot. Coalesce bursts into one folded read, and
// reconcile after gaps even when the session is in a background conversation.
export function Monitor(props: {
  id: string;
  owner: string;
  refresh: number;
  publish: (value: Snapshot | undefined, error: string) => void;
}) {
  createEffect(() => {
    props.refresh;
    const ctrl = new AbortController();
    let nextRead = 0;
    let timer: number,
      reading = false,
      dirty = false,
      failures = 0;
    let watch: ReturnType<typeof watchAgentSessionLog> | undefined;
    function schedule(delay: number) {
      if (ctrl.signal.aborted) return;
      clearTimeout(timer);
      timer = window.setTimeout(
        () => fireAndForget(read(), 'orchestrator.status'),
        Math.max(delay, nextRead - Date.now())
      );
    }
    async function follow(active: ReturnType<typeof watchAgentSessionLog>) {
      try {
        await active.fetched;
      } catch {
        if (active === watch && !ctrl.signal.aborted) {
          watch = undefined;
          active.stop();
          schedule(6000);
        }
      }
    }
    function changed() {
      if (dirty) return;
      dirty = true;
      if (!reading) schedule(250);
    }
    async function read() {
      if (reading || ctrl.signal.aborted) return;
      reading = true;
      dirty = false;
      try {
        await orchestration.verifySession(props.id, props.owner);
        if (ctrl.signal.aborted) return;

        if (!watch) {
          watch = watchAgentSessionLog(props.id, 'network-only', {
            rows: changed,
            gap: changed,
          });
          fireAndForget(follow(watch), 'orchestrator.stream');
        }
        const log = await orchestration.log(props.id, ctrl.signal);
        if (ctrl.signal.aborted) return;
        const result = activity(log);
        nextRead = Date.now() + 6000;
        failures = 0;
        props.publish(result, '');
        if (result.terminal) {
          ctrl.abort();
          clearTimeout(timer);
          watch?.stop();
          watch = undefined;
          return;
        }
        schedule(watch ? 45000 : 6000);
      } catch {
        if (ctrl.signal.aborted) return;
        watch?.stop();
        watch = undefined;
        props.publish(undefined, 'Session unavailable · Check Agents');
        nextRead = Date.now() + Math.min(60000, 3000 * 2 ** failures++);
        schedule(0);
      } finally {
        reading = false;
        if (dirty) schedule(250);
      }
    }
    fireAndForget(read(), 'orchestrator.watch');
    onCleanup(() => {
      ctrl.abort();
      clearTimeout(timer);
      watch?.stop();
    });
  });
  return null;
}
