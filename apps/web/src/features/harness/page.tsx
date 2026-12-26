import { withAuth } from '@components/app/split-layout/split-router/app-route-shell';
import { useUserId } from '@core/context/user';
import { fireAndForget } from '@core/util/fireAndForget';
import { orchestration } from '@queries/orchestration';
import { createSignal, For, onCleanup, onMount, Show } from 'solid-js';
import './harness.css';

type Score = { n: number; verified: number; failures: number; ms: number };
type Candidate = {
  workflow: string;
  current: string;
  tier: string;
  phase: string;
  until: number;
  replay: { heldOut: number; replayed: number; checks: { pass: boolean }[] };
};
type Report = {
  name: string;
  revision: string;
  version: number;
  generation: string;
  mode: string;
  automatic: boolean;
  manage: boolean;
  overview: {
    name: string;
    version: number;
    stage: string;
    verified: number;
    steps: number;
    mode: string;
  }[];
  rollback: boolean;
  routes: Record<string, string>;
  tools: string[];
  guidance: string;
  total: number;
  verified: number;
  matched: number;
  traces: {
    id: string;
    stamp: number;
    workflow: string;
    tier: string;
    durationMs: number;
    outcome: string;
    feedback?: string;
    arm?: string;
    policyVersion?: number;
  }[];
  candidate?: Candidate;
  evaluation?: {
    control?: Score;
    trial?: Score;
    active?: Score;
    ready?: boolean;
  };
  events: {
    stamp: number;
    action: string;
    actor: string;
    version: number;
    routes: Record<string, string>;
  }[];
  reviews: {
    stamp: number;
    status: string;
    rounds?: unknown[];
    routes: {
      workflow: string;
      current: string;
      tier: string;
      eligible: boolean;
      replay?: { passed: boolean };
    }[];
  }[];
  pools: { name: string; models: string[] }[];
  models: {
    target: string;
    requests: number;
    errors: number;
    ms: number;
    samples: number;
    usd: number;
    priced: number;
  }[];
};
const tabs = [
  'Overview',
  'Agents',
  'Traces',
  'Optimization',
  'Promotions',
  'Models',
];
const stamp = (value: number) => new Date(value).toLocaleString();
const routes = (map: Record<string, string>) =>
  Object.entries(map)
    .map(([workflow, tier]) => workflow + ' → ' + tier)
    .join(' · ');
export const HarnessRouteView = withAuth(() => {
  const viewer = useUserId();
  return (
    <Show when={viewer()} keyed>
      {(_owner) => <HarnessReport />}
    </Show>
  );
});

function HarnessReport() {
  const [apps, setApps] = createSignal<string[]>([]);
  const [name, setName] = createSignal('');
  const [tab, setTab] = createSignal('Overview');
  const [report, setReport] = createSignal<Report>();
  const [error, setError] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const [search, setSearch] = createSignal('');
  const [offset, setOffset] = createSignal(0);
  const [traceId, setTraceId] = createSignal('');
  const [confirm, setConfirm] = createSignal('');
  let controller: AbortController | undefined;
  onCleanup(() => controller?.abort());
  async function load(action: string) {
    if (busy()) return;
    controller = new AbortController();
    const signal = controller.signal;
    setBusy(true);
    setError('');
    setConfirm('');
    try {
      if (!name()) {
        const result = await orchestration.harness<{ names: string[] }>(
          { action: 'list' },
          signal
        );
        if (result.isErr()) {
          if (
            result.error.some(
              (e) => e.code === 'CONFLICT' || e.code === 'FORBIDDEN'
            )
          ) {
            setError(
              'Operator access could not be verified. Ask an administrator to check your Macro login and Core operator grant, then refresh.'
            );
            return;
          }
          throw Error();
        }
        if (!result.value.names.length) {
          setError('No applications are assigned to this operator.');
          return;
        }
        setApps(result.value.names);
        setName(result.value.names[0]);
      }
      const result = await orchestration.harness<Report>(
        {
          app: name(),
          action: ['verified', 'rejected'].includes(action)
            ? 'outcome'
            : action,
          result: action,
          id: traceId(),
          search: search(),
          offset: offset(),
          generation: report()?.generation,
          confirm: action !== 'report',
        },
        signal
      );
      if (result.isErr()) throw Error();
      setReport(result.value);
    } catch {
      setReport(undefined);
      setError(
        action === 'report'
          ? 'Harness reports are unavailable. Check operator access and the Core connection.'
          : 'Change unconfirmed. Refresh to check the active version and evaluation gates.'
      );
    } finally {
      setBusy(false);
    }
  }
  function refresh(action = 'report') {
    fireAndForget(load(action), 'harness.report');
  }
  onMount(() => refresh());
  function decision(action: string, label: string) {
    return (
      <button
        type="button"
        disabled={busy()}
        onClick={() => setConfirm(action)}
      >
        {label}
      </button>
    );
  }
  return (
    <main class="lm-harness" aria-busy={busy()}>
      <header>
        <div>
          <small>Large Marg Core</small>
          <h1>Harness</h1>
        </div>
        <select
          aria-label="Application"
          value={name()}
          disabled={busy()}
          onChange={(e) => {
            setName(e.currentTarget.value);
            setReport(undefined);
            setOffset(0);
            setSearch('');
            refresh();
          }}
        >
          <For each={apps()}>{(app) => <option value={app}>{app}</option>}</For>
        </select>
        <button type="button" disabled={busy()} onClick={() => refresh()}>
          {busy() ? 'Loading…' : 'Refresh'}
        </button>
      </header>
      <nav>
        <For each={tabs}>
          {(item) => (
            <button
              type="button"
              aria-pressed={tab() === item}
              onClick={() => {
                setTab(item);
                setConfirm('');
              }}
            >
              {item}
            </button>
          )}
        </For>
      </nav>
      <Show when={error()}>
        <p role="alert">{error()}</p>
      </Show>
      <Show when={report()} keyed>
        {(r) => (
          <>
            <p>
              {r.name} · Routing v{r.version} · {r.mode} ·{' '}
              {r.automatic ? 'Automatic promotion enabled' : 'Manual promotion'}
            </p>
            <Show when={confirm()}>
              {(action) => (
                <article
                  role="alert"
                  class="lm-confirm"
                  ref={(node) =>
                    queueMicrotask(() =>
                      node.scrollIntoView({ block: 'nearest' })
                    )
                  }
                >
                  <strong>
                    Confirm {action()} for {r.name} v{r.version}?
                  </strong>
                  <p>
                    {
                      {
                        verified:
                          'Only confirm after checking the actual application result for ' +
                          traceId() +
                          '.',
                        rejected:
                          'Record an unsuccessful application outcome for ' +
                          traceId() +
                          '.',
                        pause:
                          'Drops the pending trial and disables automatic changes.',
                        enable:
                          'Permits Core to start trials and promote passing routes.',
                        rollback:
                          'Restores the previous routing map and pauses automation.',
                        reject: 'Discards the pending route.',
                        canary:
                          'Sends about 10% of matching sessions to the proposed tier.',
                        promote:
                          'Moves the workflow to the proposed tier with rollback monitoring.',
                      }[action()]
                    }
                  </p>
                  <button type="button" onClick={() => refresh(action())}>
                    Confirm
                  </button>{' '}
                  <button type="button" onClick={() => setConfirm('')}>
                    Cancel
                  </button>
                </article>
              )}
            </Show>
            <Show when={tab() === 'Overview'}>
              <div class="lm-metrics">
                <article>
                  Recorded steps<b>{r.total}</b>
                </article>
                <article>
                  Verified outcomes<b>{r.verified}</b>
                </article>
                <article>
                  Reviews shown<b>{r.reviews.length}</b>
                </article>
                <article>
                  Trial stage<b>{r.candidate?.phase ?? 'None'}</b>
                </article>
              </div>
              <h2>Applications</h2>
              <For each={r.overview}>
                {(item) => (
                  <article>
                    <strong>
                      {item.name} · v{item.version}
                    </strong>{' '}
                    · {item.mode} · {item.stage}
                    <br />
                    <small>
                      {item.steps} steps · {item.verified} verified
                    </small>
                  </article>
                )}
              </For>
              <h2>Current routes</h2>
              <For each={Object.entries(r.routes)}>
                {(entry) => (
                  <article>
                    {entry[0]} <strong> → {entry[1]}</strong>
                  </article>
                )}
              </For>
              <p>
                Step and outcome counts cover retained traces, up to seven days.
                Delivery alone does not verify the result.
              </p>
            </Show>
            <Show when={tab() === 'Agents'}>
              <h2>Profile {r.revision}</h2>
              <p>{r.guidance}</p>
              <h2>Allowed tools</h2>
              <p>{r.tools.join(' · ') || 'Text only'}</p>
            </Show>
            <Show when={tab() === 'Traces'}>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setOffset(0);
                  refresh();
                }}
              >
                <input
                  placeholder="Workflow, tier, outcome or ID"
                  aria-label="Search traces"
                  maxlength={80}
                  value={search()}
                  onInput={(e) => setSearch(e.currentTarget.value)}
                />{' '}
                <button type="submit" disabled={busy()}>
                  Search
                </button>
              </form>
              <p>{r.matched} matching steps</p>
              <For each={r.traces}>
                {(t) => (
                  <article>
                    <strong>
                      {t.workflow} · {t.tier} · {t.outcome}
                    </strong>{' '}
                    {t.feedback} {t.arm}
                    <br />
                    <small>
                      {stamp(t.stamp)} · {t.durationMs} ms · v
                      {t.policyVersion ?? '—'} · {t.id}
                    </small>
                    <Show
                      when={
                        r.manage &&
                        t.outcome === 'answer' &&
                        (!t.feedback || t.feedback === 'delivered')
                      }
                    >
                      <div class="lm-actions">
                        <For each={['verified', 'rejected']}>
                          {(value) => (
                            <button
                              type="button"
                              disabled={busy()}
                              onClick={() => {
                                setTraceId(t.id);
                                setConfirm(value);
                              }}
                            >
                              {value === 'verified'
                                ? 'Verify result'
                                : 'Report failure'}
                            </button>
                          )}
                        </For>
                      </div>
                    </Show>
                  </article>
                )}
              </For>
              <For each={[-50, 50]}>
                {(by) => (
                  <button
                    type="button"
                    disabled={
                      busy() || offset() + by < 0 || offset() + by >= r.matched
                    }
                    onClick={() => {
                      setOffset(offset() + by);
                      refresh();
                    }}
                  >
                    {by < 0 ? 'Previous' : 'Next'}
                  </button>
                )}
              </For>
            </Show>
            <Show when={tab() === 'Optimization' || tab() === 'Promotions'}>
              <Show
                when={r.candidate}
                fallback={
                  <p>
                    No active trial. Reviews require ten new final steps and a
                    six-hour interval.
                  </p>
                }
              >
                {(p) => (
                  <article>
                    <strong>
                      {p().phase} · {p().workflow} · {p().current} → {p().tier}
                    </strong>
                    <p>
                      {p().replay.replayed} historical routes ·{' '}
                      {p().replay.heldOut} held out · {p().replay.checks.length}{' '}
                      fixture checks · Deadline {stamp(p().until)}
                    </p>
                    <For each={['control', 'trial', 'active'] as const}>
                      {(key) => (
                        <Show when={r.evaluation?.[key]}>
                          {(s) => (
                            <p>
                              {key} · {s().verified}/{s().n} verified ·{' '}
                              {s().failures} failures · {s().ms} ms
                            </p>
                          )}
                        </Show>
                      )}
                    </For>
                    <p>
                      {r.evaluation?.ready
                        ? 'Checks passed'
                        : 'Monitoring outcomes'}
                    </p>
                  </article>
                )}
              </Show>
            </Show>
            <Show when={tab() === 'Optimization'}>
              <h2>Recent reviews</h2>
              <For each={r.reviews} fallback={<p>No completed reviews yet.</p>}>
                {(review) => (
                  <article>
                    {stamp(review.stamp)} · {review.status} ·{' '}
                    {review.rounds?.length ?? 1} rounds
                    <For each={review.routes}>
                      {(route) => (
                        <p>
                          {route.workflow} · {route.current} → {route.tier} ·{' '}
                          {route.replay?.passed
                            ? 'Replay passed'
                            : route.eligible
                              ? 'Replay pending or failed'
                              : 'Insufficient evidence or no improvement'}
                        </p>
                      )}
                    </For>
                  </article>
                )}
              </For>
            </Show>
            <Show when={tab() === 'Promotions'}>
              <Show when={r.manage} fallback={<p>Read-only operator access</p>}>
                <div class="lm-actions">
                  {r.automatic ? (
                    decision('pause', 'Pause automation')
                  ) : r.mode === 'active' ? (
                    decision('enable', 'Enable automation')
                  ) : (
                    <p>
                      Observe mode records evaluations. Promotion is disabled.
                    </p>
                  )}
                  <Show when={r.candidate && r.candidate.phase !== 'monitor'}>
                    {decision('reject', 'Reject trial')}
                    <Show when={r.evaluation?.ready && r.mode === 'active'}>
                      {r.candidate?.phase === 'shadow'
                        ? decision('canary', 'Start canary')
                        : decision('promote', 'Promote')}
                    </Show>
                  </Show>
                  <Show when={r.rollback}>
                    {decision('rollback', 'Roll back')}
                  </Show>
                </div>
              </Show>
              <h2>Policy history</h2>
              <For each={r.events}>
                {(e) => (
                  <article>
                    <strong>
                      v{e.version} · {e.action}
                    </strong>{' '}
                    · {stamp(e.stamp)} · {e.actor}
                    <p>{routes(e.routes)}</p>
                  </article>
                )}
              </For>
            </Show>
            <Show when={tab() === 'Models'}>
              <h2>Model pools</h2>
              <For each={r.pools}>
                {(pool) => (
                  <article>
                    <strong>{pool.name}</strong> · {pool.models.join(' → ')}
                  </article>
                )}
              </For>
              <h2>Retained attempts</h2>
              <For each={r.models}>
                {(m) => (
                  <p>
                    {m.target} · {m.requests} attempts · {m.errors} errors
                    <br />
                    <small>
                      {m.samples
                        ? Math.round(m.ms / m.samples) +
                          ' ms mean for single attempts'
                        : 'Latency unavailable'}{' '}
                      ·{' '}
                      {m.priced
                        ? '$' +
                          m.usd.toFixed(4) +
                          ' estimated across ' +
                          m.priced +
                          ' priced calls'
                        : 'Pricing unavailable'}
                    </small>
                  </p>
                )}
              </For>
            </Show>
          </>
        )}
      </Show>
    </main>
  );
}
