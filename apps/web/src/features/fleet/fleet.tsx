import { ListSkeleton } from '@app/components/view-shell/ListSkeleton';
import { t } from '@app/lib/i18n';
import { useNavigate, useParams } from '@app/lib/split-router';
import { usePending } from '@app/observability/flow';
import { fleetJobRoute, fleetSplitRoute } from '@app/routes/routes';
import {
  usePageViewTracking,
  withAuth,
} from '@components/app/split-layout/split-router/app-route-shell';
import { useSettingsState } from '@core/constant/SettingsState';
import { fireAndForget } from '@core/util/fireAndForget';
import ArrowLeftIcon from '@icon/system/regular/arrow-left.svg';
import CopyIcon from '@icon/system/regular/copy.svg';
import { useFleetJobQuery, useFleetQuery } from '@queries/fleet';
import { queryReadyGate } from '@queries/gate';
import type { FleetOverview } from '@service-cognition/generated/schemas';
import { Button, CopyButton } from '@ui';
import { type JSX, Match, Show, Switch } from 'solid-js';
import { FleetJobView } from './views/fleet-job';
import { FleetOverviewView } from './views/fleet-overview';

function Loading() {
  return (
    <ListSkeleton.Root label={t('fleet.loading')}>
      <div class="flex flex-col gap-3">
        <ListSkeleton.Bar class="h-20 w-full rounded-xl" />
        <ListSkeleton.Bar class="h-40 w-full rounded-xl" />
      </div>
    </ListSkeleton.Root>
  );
}

function LoadFailed(props: { onRetry: () => void }) {
  return (
    <div class="flex flex-wrap items-center gap-3 text-sm">
      <p role="alert">{t('fleet.loadFailed')}</p>
      <Button variant="secondary" onClick={() => props.onRetry()}>
        {t('fleet.retry')}
      </Button>
    </div>
  );
}

function Setup(props: { title: string; help: string; children?: JSX.Element }) {
  return (
    <div class="flex max-w-xl flex-col items-start gap-3 text-sm">
      <div class="flex flex-col gap-1">
        <h2 class="text-base font-semibold">{props.title}</h2>
        <p class="text-ink-muted">{props.help}</p>
      </div>
      {props.children}
    </div>
  );
}

function OpenIntegrations() {
  const { openSettings } = useSettingsState();
  return (
    <Button variant="primary" onClick={() => openSettings('Connected')}>
      {t('fleet.openIntegrations')}
    </Button>
  );
}

function Overview(props: {
  fleet: FleetOverview;
  onOpenJob: (jobId: string) => void;
}) {
  const connected = () =>
    props.fleet.status === 'connected' ? props.fleet : undefined;
  const unconnected = () =>
    props.fleet.status === 'not_connected' ? props.fleet : undefined;
  return (
    <Switch>
      <Match when={connected()}>
        {(fleet) => (
          <FleetOverviewView
            printers={fleet().printers}
            jobs={fleet().jobs}
            onOpenJob={props.onOpenJob}
          />
        )}
      </Match>
      <Match when={unconnected()}>
        {(fleet) => (
          <Setup
            title={t('fleet.notConnected')}
            help={t('fleet.notConnectedHelp')}
          >
            <div class="flex max-w-full items-center gap-2">
              <code class="min-w-0 break-all rounded-md bg-inline-code px-2 py-1 text-xs">
                {fleet().server_url}
              </code>
              <CopyButton
                variant="ghost"
                size="icon-sm"
                aria-label={t('fleet.copyAddress')}
                onClick={() =>
                  navigator.clipboard.writeText(fleet().server_url)
                }
                icon={<CopyIcon class="size-3.5" />}
              />
            </div>
            <OpenIntegrations />
          </Setup>
        )}
      </Match>
      <Match when={props.fleet.status === 'needs_sign_in'}>
        <Setup title={t('fleet.needsSignIn')} help={t('fleet.needsSignInHelp')}>
          <OpenIntegrations />
        </Setup>
      </Match>
      <Match when={props.fleet.status === 'not_configured'}>
        <Setup
          title={t('fleet.notConfigured')}
          help={t('fleet.notConfiguredHelp')}
        />
      </Match>
    </Switch>
  );
}

function Job(props: { jobId: string; fleet: FleetOverview | undefined }) {
  const query = useFleetJobQuery(() => props.jobId);
  usePending('fleet.job', () => query.isLoading);
  const job = () => (queryReadyGate(query) ? query.data : undefined);
  const printers = () =>
    props.fleet?.status === 'connected' ? props.fleet.printers : [];
  return (
    <Switch>
      <Match when={job()}>
        {(ready) => (
          <>
            <Show when={query.isError}>
              <p role="status" class="text-sm text-failure">
                {t('fleet.staleNotice')}
              </p>
            </Show>
            <FleetJobView job={ready()} printers={printers()} />
          </>
        )}
      </Match>
      <Match when={query.isError}>
        <LoadFailed
          onRetry={() => fireAndForget(query.refetch(), 'fleet-job')}
        />
      </Match>
      <Match when={query.isPending}>
        <Loading />
      </Match>
    </Switch>
  );
}

function Fleet() {
  const navigate = useNavigate();
  const params = useParams<{ jobId?: string }>();
  const query = useFleetQuery();
  usePending('fleet.overview', () => query.isLoading);
  const fleet = () => (queryReadyGate(query) ? query.data : undefined);
  const reload = () => fireAndForget(query.refetch(), 'fleet');
  const openJob = (jobId: string) =>
    fireAndForget(
      navigate({ route: fleetJobRoute, params: { jobId } }),
      'fleet-open-job'
    );
  const openList = () =>
    fireAndForget(
      navigate({ route: fleetSplitRoute, params: {} }),
      'fleet-open-list'
    );

  return (
    <main class="h-full overflow-y-auto bg-panel text-ink">
      <div class="mx-auto flex max-w-4xl flex-col gap-6 p-4 touch:pt-(--mobile-content-inset-top) sm:p-8">
        <Show
          when={params.jobId}
          keyed
          fallback={
            <>
              <header class="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h1 class="text-xl font-semibold">{t('fleet.title')}</h1>
                  <p class="mt-1 text-sm text-ink-muted">
                    {t('fleet.subtitle')}
                  </p>
                </div>
                <Show when={fleet()?.status === 'connected'}>
                  <Button
                    variant="secondary"
                    disabled={query.isFetching}
                    onClick={reload}
                  >
                    {t('fleet.refresh')}
                  </Button>
                </Show>
              </header>
              <Switch>
                <Match when={fleet()}>
                  {(ready) => (
                    <>
                      <Show when={query.isError}>
                        <p role="status" class="text-sm text-failure">
                          {t('fleet.staleNotice')}
                        </p>
                      </Show>
                      <Overview fleet={ready()} onOpenJob={openJob} />
                    </>
                  )}
                </Match>
                <Match when={query.isError}>
                  <LoadFailed onRetry={reload} />
                </Match>
                <Match when={query.isPending}>
                  <Loading />
                </Match>
              </Switch>
            </>
          }
        >
          {(jobId) => (
            <>
              <div>
                <Button variant="ghost" onClick={openList}>
                  <ArrowLeftIcon class="size-4" />
                  {t('fleet.back')}
                </Button>
              </div>
              <Job jobId={jobId} fleet={fleet()} />
            </>
          )}
        </Show>
      </div>
    </main>
  );
}

export const FleetRouteView = withAuth(() => {
  usePageViewTracking('fleet');
  return <Fleet />;
});
