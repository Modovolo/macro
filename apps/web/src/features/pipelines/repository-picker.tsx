import { usePending } from '@app/observability/flow';
import { fireAndForget } from '@core/util/fireAndForget';
import { thrownResultErrorHasCode, throwOnErr } from '@core/util/result';
import { authServiceClient } from '@service-auth/client';
import { useInfiniteQuery } from '@tanstack/solid-query';
import { Button } from '@ui';
import { createMemo, createSignal, For, Show } from 'solid-js';

export function RepositoryPicker(props: {
  userId: string;
  githubUserId?: string;
  watched: readonly string[];
  remaining: number;
  onAdd: (repositories: string[]) => void;
  onReconnect: () => void;
}) {
  const [filter, setFilter] = createSignal('');
  const [selected, setSelected] = createSignal<string[]>([]);
  const query = useInfiniteQuery(() => ({
    queryKey: ['pipelines', props.userId, props.githubUserId, 'repositories'],
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) =>
      throwOnErr(() =>
        authServiceClient.listGithubWorkflowRepositories(pageParam, signal)
      ),
    getNextPageParam: (page) => page.next_page ?? undefined,
    staleTime: 60_000,
    retry: false,
    gcTime: 0,
  }));
  usePending('pipelines.repositories', () => query.isLoading);

  const reconnect = () =>
    thrownResultErrorHasCode(query.error, 'NOT_FOUND') ||
    thrownResultErrorHasCode(query.error, 'REAUTHENTICATION_REQUIRED');
  const revoked = () =>
    reconnect() || thrownResultErrorHasCode(query.error, 'FORBIDDEN');
  const matches = createMemo(() => {
    if (revoked()) return [];
    const term = filter().trim().toLowerCase();
    const repositories =
      query.data?.pages.flatMap((page) => page.repositories) ?? [];
    return [...new Set(repositories.map((repo) => repo.toLowerCase()))].filter(
      (repo) => repo.includes(term) && !props.watched.includes(repo)
    );
  });
  const pending = () =>
    selected().filter((repo) => !props.watched.includes(repo));

  function toggle(repository: string, checked: boolean) {
    if (!checked) {
      setSelected((repos) => repos.filter((repo) => repo !== repository));
    } else if (pending().length < props.remaining) {
      setSelected([...pending(), repository]);
    }
  }

  return (
    <section
      aria-label="Browse GitHub repositories"
      class="space-y-3 rounded-lg border border-edge p-4"
    >
      <label class="grid max-w-md gap-1 text-sm font-medium">
        Search GitHub repositories
        <input
          type="search"
          placeholder="Organization or repository name"
          class="min-w-0 rounded-md border border-edge bg-panel px-3 py-1.5 text-sm text-ink focus-visible:outline-2 focus-visible:outline-accent"
          value={filter()}
          onInput={(event) => setFilter(event.currentTarget.value)}
        />
      </label>
      <Show when={query.isLoading}>
        <p role="status" class="text-sm text-ink-muted">
          Loading GitHub repositories…
        </p>
      </Show>
      <Show when={query.isError}>
        <div class="flex flex-wrap items-center gap-2 text-sm">
          <p role="alert">
            {reconnect()
              ? 'Connect your GitHub account again to browse repositories.'
              : 'Could not load GitHub repositories.'}
          </p>
          <Button
            variant="secondary"
            disabled={query.isFetching}
            onClick={() => {
              if (reconnect()) props.onReconnect();
              else fireAndForget(query.refetch(), 'pipelines-repositories');
            }}
          >
            {reconnect() ? 'Reconnect GitHub' : 'Retry'}
          </Button>
        </div>
      </Show>
      <Show when={matches().length > 0}>
        <ul class="max-h-56 divide-y divide-edge overflow-y-auto rounded-md border border-edge">
          <For each={matches()}>
            {(repository) => (
              <li>
                <label class="flex min-w-0 cursor-pointer items-center gap-2 px-3 py-2 text-sm hover:bg-hover">
                  <input
                    type="checkbox"
                    checked={pending().includes(repository)}
                    disabled={
                      !pending().includes(repository) &&
                      pending().length >= props.remaining
                    }
                    onChange={(event) =>
                      toggle(repository, event.currentTarget.checked)
                    }
                  />
                  <span class="break-all">{repository}</span>
                </label>
              </li>
            )}
          </For>
        </ul>
      </Show>
      <Show when={!query.isPending && !query.isError && matches().length === 0}>
        <p role="status" class="text-sm text-ink-muted">
          {query.hasNextPage
            ? 'No matches in the repositories loaded so far.'
            : 'No matching unwatched repositories.'}
        </p>
      </Show>
      <div class="flex flex-wrap items-center gap-2">
        <Button
          disabled={
            revoked() ||
            pending().length === 0 ||
            pending().length > props.remaining
          }
          onClick={() => {
            props.onAdd(pending());
            setSelected([]);
          }}
        >
          {pending().length > 0
            ? `Add selected (${pending().length})`
            : 'Add selected'}
        </Button>
        <Show when={query.hasNextPage && !revoked()}>
          <Button
            variant="secondary"
            disabled={query.isFetching}
            onClick={() =>
              fireAndForget(query.fetchNextPage(), 'pipelines-repositories')
            }
          >
            {query.isFetchingNextPage ? 'Loading…' : 'Load more repositories'}
          </Button>
        </Show>
        <Show when={props.remaining === 0}>
          <span class="text-sm text-ink-muted">
            Remove a watched repository to add another.
          </span>
        </Show>
      </div>
    </section>
  );
}
