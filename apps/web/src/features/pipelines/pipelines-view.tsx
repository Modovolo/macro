import { usePending } from '@app/observability/flow';
import {
  usePageViewTracking,
  withAuth,
} from '@components/app/split-layout/split-router/app-route-shell';
import { linkGithubAccount } from '@core/auth/authorize-github';
import { useUserId } from '@core/context/user';
import { fireAndForget } from '@core/util/fireAndForget';
import { thrownResultErrorHasCode, throwOnErr } from '@core/util/result';
import ArrowUpRightIcon from '@icon/system/regular/arrow-up-right.svg';
import GitBranchIcon from '@icon/system/regular/git-branch.svg';
import { useGithubLinkStatusQuery } from '@queries/auth';
import { authServiceClient } from '@service-auth/client';
import type { GithubWorkflowRun } from '@service-auth/generated/schemas';
import { makePersisted } from '@solid-primitives/storage';
import { queryOptions, useMutation, useQueries } from '@tanstack/solid-query';
import { Button } from '@ui';
import {
  createMemo,
  createSignal,
  For,
  onCleanup,
  onMount,
  Show,
} from 'solid-js';
import { RepositoryPicker } from './repository-picker';

const MAX_REPOSITORIES = 8;
const REPOSITORY = /^[a-z0-9-]{1,39}\/[a-z0-9_.-]{1,100}$/i;
const FAILED = new Set(['failure', 'timed_out', 'startup_failure']);
const TABS = ['Active', 'Failures', 'History'] as const;
type Tab = (typeof TABS)[number];
type Run = GithubWorkflowRun & { repository: string };
const runDateFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

const fieldClass =
  'min-w-0 rounded-md border border-edge bg-panel px-3 py-1.5 text-sm text-ink focus-visible:outline-2 focus-visible:outline-accent';

function runState(run: Run) {
  return run.conclusion ?? run.status ?? 'unknown';
}

function stateLabel(state: string) {
  const label = state.replaceAll('_', ' ');
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function elapsed(start: string, end: number) {
  const minutes = Math.max(0, Math.floor((end - Date.parse(start)) / 60_000));
  if (minutes < 1) return '<1 min';
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function LoadError(props: { error: unknown }) {
  const message = () => {
    if (thrownResultErrorHasCode(props.error, 'FORBIDDEN'))
      return 'Not accessible to your linked GitHub account.';
    if (thrownResultErrorHasCode(props.error, 'RATE_LIMITED'))
      return 'GitHub rate limit reached. Try again later.';
    return 'Could not load runs. Try refreshing.';
  };
  return <span>{message()}</span>;
}

function RunRow(props: { run: Run; now: number }) {
  const state = () => runState(props.run);
  const duration = () =>
    elapsed(
      props.run.run_started_at ?? props.run.created_at,
      props.run.status === 'completed'
        ? Date.parse(props.run.updated_at)
        : props.now
    );
  const date = () => new Date(props.run.updated_at);

  return (
    <li>
      <a
        href={`https://github.com/${props.run.repository}/actions/runs/${props.run.id}`}
        target="_blank"
        rel="noopener noreferrer"
        class="grid gap-2 px-4 py-3 hover:bg-hover sm:grid-cols-[minmax(0,1fr)_8rem_9rem_auto] sm:items-center"
      >
        <div class="min-w-0">
          <div class="truncate text-sm font-medium text-ink">
            {props.run.name ?? props.run.display_title}
            <span class="ml-2 font-normal text-ink-muted">
              #{props.run.run_number}
            </span>
          </div>
          <div class="mt-1 flex min-w-0 items-center gap-2 text-xs text-ink-muted">
            <span class="truncate">{props.run.repository}</span>
            <Show when={props.run.head_branch}>
              <GitBranchIcon class="size-3 shrink-0" />
              <span class="truncate">{props.run.head_branch}</span>
            </Show>
          </div>
        </div>
        <span
          class="flex items-center gap-2 text-xs text-ink-muted"
          classList={{
            'text-failure': FAILED.has(state()),
            'text-success': state() === 'success',
            'text-accent': state() === 'in_progress',
          }}
        >
          <span class="size-1.5 rounded-full bg-current" />
          {stateLabel(state())}
        </span>
        <div class="text-xs text-ink-muted">
          <time datetime={props.run.updated_at}>
            {runDateFormat.format(date())}
          </time>
          <span class="block">{duration()}</span>
        </div>
        <ArrowUpRightIcon class="hidden size-3.5 text-ink-muted sm:block" />
      </a>
    </li>
  );
}

function Pipelines(props: { userId: string }) {
  const github = useGithubLinkStatusQuery({ refetchOnMount: 'always' });
  const [repositories, setRepositories] = makePersisted(
    createSignal<string[]>([]),
    {
      name: `macro:pipelines:repositories:${props.userId}`,
    }
  );
  const [repoInput, setRepoInput] = createSignal('');
  const [inputError, setInputError] = createSignal('');
  const [browsing, setBrowsing] = createSignal(false);
  const [tab, setTab] = createSignal<Tab>('Active');
  const [repoFilter, setRepoFilter] = createSignal('');
  const [branchFilter, setBranchFilter] = createSignal('');
  const [workflowFilter, setWorkflowFilter] = createSignal('');
  const [resultFilter, setResultFilter] = createSignal('');
  const [now, setNow] = createSignal(Date.now());
  onMount(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    onCleanup(() => window.clearInterval(timer));
  });

  const linked = () => github.isSuccess && github.data.status === 'linked';
  function useRuns(active: boolean) {
    const interval = active ? 60_000 : 90_000;
    return useQueries(() => ({
      queries: repositories().map((repository) =>
        queryOptions({
          queryKey: [
            'pipelines',
            props.userId,
            github.data?.userId,
            repository,
            active,
          ],
          queryFn: async ({ signal }) => {
            const response = await throwOnErr(() =>
              authServiceClient.listGithubWorkflowRuns(
                repository,
                signal,
                active
              )
            );
            return response.workflow_runs.map((run) => ({
              ...run,
              repository,
            }));
          },
          enabled: linked(),
          staleTime: interval,
          refetchInterval: (query) =>
            query.state.status === 'error' ? false : interval,
          retry: false,
          gcTime: 0,
        })
      ),
    }));
  }

  const activeQueries = useRuns(true);
  const historyQueries = useRuns(false);
  const displayedQueries = () =>
    tab() === 'Active' ? activeQueries : historyQueries;
  const allQueries = () => [...activeQueries, ...historyQueries];
  usePending('pipelines.github-link', () => github.isLoading);
  usePending('pipelines.active-runs', () =>
    activeQueries.some((query) => query.isLoading)
  );
  usePending('pipelines.history', () =>
    historyQueries.some((query) => query.isLoading)
  );

  const reconnect = () =>
    github.data?.status === 'reauthentication_required' ||
    allQueries().some((query) =>
      thrownResultErrorHasCode(query.error, 'REAUTHENTICATION_REQUIRED')
    );
  const unlinked = () =>
    github.data?.status === 'unlinked' ||
    allQueries().some((query) =>
      thrownResultErrorHasCode(query.error, 'NOT_FOUND')
    );
  const accessError = (index: number) =>
    [activeQueries[index]?.error, historyQueries[index]?.error].find((error) =>
      thrownResultErrorHasCode(error, 'FORBIDDEN')
    );
  const link = useMutation(() => ({
    mutationFn: () => linkGithubAccount('Could not connect to GitHub.'),
    onSuccess: async (linked) => {
      if (linked) await refresh();
    },
  }));

  function sortedRuns(queries: typeof activeQueries) {
    if (!linked() || reconnect() || unlinked()) return [];
    return queries
      .flatMap((query, index) => (accessError(index) ? [] : (query.data ?? [])))
      .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
  }

  const byTab = createMemo(() => {
    const history = sortedRuns(historyQueries);
    return {
      Active: sortedRuns(activeQueries).filter(
        (run) => run.status !== 'completed' && !run.conclusion
      ),
      Failures: history.filter((run) => FAILED.has(runState(run))),
      History: history.filter(
        (run) => run.status === 'completed' || run.conclusion
      ),
    };
  });
  const visibleRuns = createMemo(() =>
    byTab()[tab()].filter(
      (run) =>
        (!repoFilter() || run.repository === repoFilter()) &&
        (!workflowFilter() ||
          (run.name ?? run.display_title)
            .toLowerCase()
            .includes(workflowFilter().trim().toLowerCase())) &&
        (!branchFilter() ||
          run.head_branch
            ?.toLowerCase()
            .includes(branchFilter().trim().toLowerCase())) &&
        (tab() !== 'History' ||
          !resultFilter() ||
          runState(run) === resultFilter())
    )
  );

  async function refresh() {
    const result = await github.refetch();
    if (result.data?.status === 'linked') {
      await Promise.all(allQueries().map((query) => query.refetch()));
    }
  }

  function addRepository(event: SubmitEvent) {
    event.preventDefault();
    const repository = repoInput().trim().toLowerCase();
    if (
      !REPOSITORY.test(repository) ||
      repository.endsWith('/.') ||
      repository.endsWith('/..')
    ) {
      setInputError('Enter a GitHub repository as owner/name.');
      return;
    }
    if (repositories().includes(repository)) {
      setInputError('This repository is already on your dashboard.');
      return;
    }
    addRepositories([repository]);
    setRepoInput('');
  }

  function addRepositories(selected: string[]) {
    const next = [...new Set([...repositories(), ...selected])];
    if (next.length > MAX_REPOSITORIES) {
      setInputError(`You can watch up to ${MAX_REPOSITORIES} repositories.`);
      return;
    }
    setRepositories(next);
    setInputError('');
  }

  function removeRepository(repository: string) {
    setRepositories(repositories().filter((value) => value !== repository));
    if (repoFilter() === repository) setRepoFilter('');
    setInputError('');
  }

  return (
    <div class="h-full overflow-y-auto bg-panel text-ink">
      <div class="mx-auto max-w-5xl space-y-6 p-4 sm:p-8">
        <header class="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 class="text-2xl font-semibold">Pipelines</h1>
            <p class="mt-1 text-sm text-ink-muted">
              GitHub Actions across your watched repositories
            </p>
          </div>
          <Show when={linked()}>
            <Button
              variant="secondary"
              disabled={
                github.isFetching ||
                allQueries().some((query) => query.isFetching)
              }
              onClick={() => fireAndForget(refresh(), 'pipelines-refresh')}
            >
              Refresh
            </Button>
          </Show>
        </header>

        <Show when={github.isLoading}>
          <p role="status" class="text-sm text-ink-muted">
            Checking GitHub connection…
          </p>
        </Show>
        <Show when={github.isError}>
          <div class="flex flex-wrap items-center gap-3 text-sm">
            <p role="alert">Could not check your GitHub connection.</p>
            <Button
              variant="secondary"
              onClick={() => fireAndForget(refresh(), 'pipelines-refresh')}
            >
              Retry
            </Button>
          </div>
        </Show>
        <Show when={reconnect() || unlinked()}>
          <Button onClick={() => link.mutate()} disabled={link.isPending}>
            {reconnect() ? 'Reconnect GitHub' : 'Connect GitHub'}
          </Button>
          <Show when={link.isError}>
            <p role="alert" class="text-sm text-failure">
              Could not start GitHub authorization.
            </p>
          </Show>
        </Show>

        <Show when={linked() && !reconnect() && !unlinked()}>
          <section class="space-y-3" aria-label="Watched repositories">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-sm font-semibold">Watched repositories</h2>
              <Button
                variant="secondary"
                aria-expanded={browsing()}
                onClick={() => setBrowsing(!browsing())}
              >
                {browsing() ? 'Close repository picker' : 'Add repositories'}
              </Button>
            </div>
            <Show when={browsing()}>
              <RepositoryPicker
                userId={props.userId}
                githubUserId={github.data?.userId}
                watched={repositories()}
                remaining={MAX_REPOSITORIES - repositories().length}
                onAdd={addRepositories}
                onReconnect={() => link.mutate()}
              />
              <form
                class="flex flex-wrap items-end gap-2"
                onSubmit={addRepository}
              >
                <label class="grid gap-1.5 text-sm font-medium">
                  Add by repository name
                  <input
                    class={fieldClass}
                    placeholder="owner/repository"
                    value={repoInput()}
                    onInput={(event) => setRepoInput(event.currentTarget.value)}
                    required
                  />
                </label>
                <Button type="submit" variant="secondary">
                  Add
                </Button>
              </form>
            </Show>
            <Show when={inputError()}>
              <p role="alert" class="text-sm text-failure">
                {inputError()}
              </p>
            </Show>
            <ul class="grid gap-2 sm:grid-cols-2">
              <For each={repositories()}>
                {(repository, index) => {
                  const query = () => displayedQueries()[index()];
                  const denied = () => accessError(index());
                  const error = () => denied() ?? query()?.error;
                  const updatedAt = () =>
                    denied() ? 0 : (query()?.dataUpdatedAt ?? 0);
                  return (
                    <li class="flex items-start justify-between gap-3 rounded-md border border-edge px-3 py-2">
                      <div class="min-w-0 break-all text-sm">
                        <span class="font-medium">{repository}</span>
                        <div class="mt-0.5 text-xs text-ink-muted">
                          <Show
                            when={error()}
                            fallback={
                              <Show
                                when={updatedAt()}
                                fallback={
                                  query()?.isFetching
                                    ? 'Checking GitHub…'
                                    : 'Not checked yet'
                                }
                              >
                                {(timestamp) => (
                                  <time
                                    datetime={new Date(
                                      timestamp()
                                    ).toISOString()}
                                    title={runDateFormat.format(timestamp())}
                                  >
                                    {query()?.isFetching
                                      ? 'Refreshing · checked '
                                      : 'Checked '}
                                    {elapsed(
                                      new Date(timestamp()).toISOString(),
                                      now()
                                    )}{' '}
                                    ago
                                  </time>
                                )}
                              </Show>
                            }
                          >
                            {(failure) => (
                              <>
                                <LoadError error={failure()} />
                                <Show when={updatedAt()}>
                                  {(timestamp) => (
                                    <>
                                      {' '}
                                      Showing results last checked{' '}
                                      {elapsed(
                                        new Date(timestamp()).toISOString(),
                                        now()
                                      )}{' '}
                                      ago.
                                    </>
                                  )}
                                </Show>
                              </>
                            )}
                          </Show>
                        </div>
                      </div>
                      <button
                        type="button"
                        class="shrink-0 rounded-full px-1 text-ink-muted hover:text-ink"
                        aria-label={`Remove ${repository}`}
                        onClick={() => removeRepository(repository)}
                      >
                        ×
                      </button>
                    </li>
                  );
                }}
              </For>
            </ul>
          </section>

          <Show
            when={repositories().length > 0}
            fallback={
              <p class="text-sm text-ink-muted">
                Add a repository to see its workflow runs.
              </p>
            }
          >
            <section class="space-y-3" aria-label="Workflow runs">
              <div
                class="flex flex-wrap gap-2"
                role="group"
                aria-label="Run view"
              >
                <For each={TABS}>
                  {(item) => (
                    <Button
                      variant={tab() === item ? 'secondary' : 'ghost'}
                      aria-pressed={tab() === item}
                      onClick={() => setTab(item)}
                    >
                      {item}{' '}
                      <span class="text-ink-muted">{byTab()[item].length}</span>
                    </Button>
                  )}
                </For>
              </div>
              <div class="flex flex-wrap gap-2">
                <select
                  class={fieldClass}
                  aria-label="Filter by repository"
                  value={repoFilter()}
                  onChange={(event) => setRepoFilter(event.currentTarget.value)}
                >
                  <option value="">All repositories</option>
                  <For each={repositories()}>
                    {(repo) => <option value={repo}>{repo}</option>}
                  </For>
                </select>
                <input
                  class={fieldClass}
                  aria-label="Filter by branch"
                  placeholder="Filter branch"
                  value={branchFilter()}
                  onInput={(event) =>
                    setBranchFilter(event.currentTarget.value)
                  }
                />
                <input
                  class={fieldClass}
                  aria-label="Filter by workflow"
                  placeholder="Filter workflow"
                  value={workflowFilter()}
                  onInput={(event) =>
                    setWorkflowFilter(event.currentTarget.value)
                  }
                />
                <Show when={tab() === 'History'}>
                  <select
                    class={fieldClass}
                    aria-label="Filter by result"
                    value={resultFilter()}
                    onChange={(event) =>
                      setResultFilter(event.currentTarget.value)
                    }
                  >
                    <option value="">All results</option>
                    <For
                      each={[...new Set(byTab().History.map(runState))].sort()}
                    >
                      {(state) => (
                        <option value={state}>{stateLabel(state)}</option>
                      )}
                    </For>
                  </select>
                </Show>
              </div>
              <div class="overflow-hidden rounded-lg border border-edge">
                <ul
                  class="divide-y divide-edge"
                  aria-label={`${tab()} workflow runs`}
                >
                  <For
                    each={visibleRuns()}
                    fallback={
                      <li role="status" class="p-4 text-sm text-ink-muted">
                        {displayedQueries().some((query) => query.isLoading)
                          ? 'Loading workflow runs…'
                          : displayedQueries().some((query) => query.isError) ||
                              repositories().some((_, index) =>
                                accessError(index)
                              )
                            ? 'No matching runs in available results. Check repository status above.'
                            : tab() === 'Active'
                              ? 'No matching active workflow runs.'
                              : 'No matching workflow runs.'}
                      </li>
                    }
                  >
                    {(run) => <RunRow run={run} now={now()} />}
                  </For>
                </ul>
              </div>
              <p class="text-xs text-ink-muted">
                {tab() !== 'Active' && 'Latest 50 runs per repository. '}Select
                a run to open it in GitHub.
              </p>
            </section>
          </Show>
        </Show>
      </div>
    </div>
  );
}

export const PipelinesRouteView = withAuth(() => {
  usePageViewTracking('pipelines');
  const userId = useUserId();
  return (
    <Show when={userId()} keyed>
      {(id) => <Pipelines userId={id} />}
    </Show>
  );
});
