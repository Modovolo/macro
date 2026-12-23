import { ListSkeleton } from '@app/components/view-shell/ListSkeleton';
import { t } from '@app/lib/i18n';
import { usePending } from '@app/observability/flow';
import {
  usePageViewTracking,
  withAuth,
} from '@components/app/split-layout/split-router/app-route-shell';
import { fireAndForget } from '@core/util/fireAndForget';
import type { QueryAccount } from '@queries/auth/account-scope';
import { useQueryAccount } from '@queries/auth/use-query-account';
import { queryReadyGate } from '@queries/gate';
import { Button } from '@ui';
import { Match, Show, Switch } from 'solid-js';
import { useNetworkStatusQuery } from './queries/status';
import { NetworkOverview } from './views/network-overview';

function Loading() {
  return (
    <ListSkeleton.Root label={t('network.loading')}>
      <div class="flex flex-col gap-3">
        <ListSkeleton.Bar class="h-20 w-full rounded-xl" />
        <ListSkeleton.Bar class="h-40 w-full rounded-xl" />
      </div>
    </ListSkeleton.Root>
  );
}

function AccountNetwork(props: { account: QueryAccount }) {
  // The parent remounts this for every account session, so it never changes.
  const query = useNetworkStatusQuery(props.account);
  usePending('network.status', () => query.isLoading);
  const report = () => (queryReadyGate(query) ? query.data : undefined);
  const status = () => {
    // A thrown read keeps the previous data in the cache; never draw it.
    if (query.isError) return undefined;
    const current = report();
    return current?.kind === 'ready' ? current.status : undefined;
  };
  const refresh = () => fireAndForget(query.refetch(), 'network-status');

  return (
    <>
      <div>
        <Button
          variant="secondary"
          disabled={query.isFetching}
          onClick={refresh}
        >
          {t('network.refresh')}
        </Button>
      </div>
      <Switch>
        <Match when={status()}>
          {(ready) => <NetworkOverview status={ready()} />}
        </Match>
        <Match when={report()?.kind === 'denied'}>
          <p role="alert" class="text-sm text-failure">
            {t('network.accessDenied')}
          </p>
        </Match>
        <Match when={query.isError || report()?.kind === 'failed'}>
          <p role="alert" class="text-sm text-failure">
            {t('network.loadFailed')}
          </p>
        </Match>
        <Match when={query.isPending}>
          <Loading />
        </Match>
      </Switch>
    </>
  );
}

function Network() {
  const account = useQueryAccount();

  return (
    <main class="h-full overflow-y-auto bg-panel text-ink">
      <div class="mx-auto flex max-w-5xl flex-col gap-6 p-4 touch:pt-(--mobile-content-inset-top) sm:p-8">
        <header>
          <h1 class="text-xl font-semibold">{t('network.title')}</h1>
          <p class="mt-1 text-sm text-ink-muted">{t('network.subtitle')}</p>
        </header>
        <Show when={account()} keyed fallback={<Loading />}>
          {(current) => <AccountNetwork account={current} />}
        </Show>
      </div>
    </main>
  );
}

export const NetworkRouteView = withAuth(() => {
  usePageViewTracking('network');
  return <Network />;
});
