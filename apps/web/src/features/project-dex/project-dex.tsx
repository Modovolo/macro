import { ListSkeleton } from '@app/components/view-shell/ListSkeleton';
import { t } from '@app/lib/i18n';
import { useNavigate, useParams } from '@app/lib/split-router';
import { usePending } from '@app/observability/flow';
import {
  projectDexEntryRoute,
  projectDexProjectRoute,
} from '@app/routes/routes';
import {
  usePageViewTracking,
  withAuth,
} from '@components/app/split-layout/split-router/app-route-shell';
import { fireAndForget } from '@core/util/fireAndForget';
import { queryReadyGate } from '@queries/gate';
import {
  projectDexImageUrl,
  useProjectIndexQuery,
  useProjectManifestQuery,
} from '@queries/project-dex';
import { Button, Tabs } from '@ui';
import { Match, Show, Switch } from 'solid-js';
import { EntryDetail } from './views/entry-detail';
import { ProjectEntries } from './views/project-entries';

function ProjectDex() {
  const navigate = useNavigate();
  const params = useParams<{ project?: string; entry?: string }>();
  const index = useProjectIndexQuery();
  const projects = () => (queryReadyGate(index) ? index.data : undefined);
  /** The project in the URL, else the first there is. */
  const projectId = () => params.project ?? projects()?.[0]?.id;
  const manifest = useProjectManifestQuery(projectId);
  usePending('project-dex.index', () => index.isLoading);
  usePending('project-dex.project', () => manifest.isLoading);
  const project = () => (queryReadyGate(manifest) ? manifest.data : undefined);
  const failed = () => index.isError || manifest.isError;
  const entry = () =>
    project()?.entries.find((candidate) => candidate.id === params.entry);

  const openProject = (id: string) =>
    fireAndForget(
      navigate({ route: projectDexProjectRoute, params: { project: id } }),
      'project-dex-open-project'
    );
  const openEntry = (project: string, entryId: string) =>
    fireAndForget(
      navigate({
        route: projectDexEntryRoute,
        params: { project, entry: entryId },
      }),
      'project-dex-open-entry'
    );
  const retry = () => {
    if (index.isError) fireAndForget(index.refetch(), 'project-dex');
    if (manifest.isError) fireAndForget(manifest.refetch(), 'project-dex');
  };

  return (
    <main class="h-full overflow-y-auto bg-panel text-ink">
      <div class="mx-auto flex max-w-5xl flex-col gap-6 p-4 touch:pt-(--mobile-content-inset-top) sm:p-8">
        <header class="flex flex-wrap items-center gap-x-4 gap-y-3">
          <h1 class="text-xl font-semibold">{t('projectDex.title')}</h1>
          <Show when={projects()?.length}>
            <Tabs
              aria-label={t('projectDex.projects')}
              value={projectId()}
              onChange={openProject}
              options={(projects() ?? []).map((item) => ({
                value: item.id,
                label: item.title,
              }))}
            />
          </Show>
        </header>

        <Switch>
          <Match when={project()}>
            {(ready) => (
              <Show
                when={params.entry}
                fallback={
                  <Show when={ready().id} keyed>
                    <ProjectEntries
                      project={ready()}
                      imageUrl={projectDexImageUrl}
                      onOpen={(id) => openEntry(ready().id, id)}
                    />
                  </Show>
                }
              >
                <Show
                  when={entry()}
                  keyed
                  fallback={
                    <div class="flex flex-wrap items-center gap-3 text-sm">
                      <p>{t('projectDex.noEntry')}</p>
                      <Button
                        variant="secondary"
                        onClick={() => openProject(ready().id)}
                      >
                        {t('projectDex.back')}
                      </Button>
                    </div>
                  }
                >
                  {(found) => (
                    <EntryDetail
                      project={ready()}
                      entry={found}
                      imageUrl={projectDexImageUrl}
                      onBack={() => openProject(ready().id)}
                      onOpen={(id) => openEntry(ready().id, id)}
                    />
                  )}
                </Show>
              </Show>
            )}
          </Match>
          <Match when={failed()}>
            <div class="flex flex-wrap items-center gap-3 text-sm">
              <p role="alert">{t('projectDex.loadFailed')}</p>
              <Button variant="secondary" onClick={retry}>
                {t('projectDex.retry')}
              </Button>
            </div>
          </Match>
          <Match when={projects()?.length === 0}>
            <p class="text-sm text-ink-muted">{t('projectDex.noProjects')}</p>
          </Match>
          <Match when={true}>
            <ListSkeleton.Root label={t('projectDex.loading')}>
              <div class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                <ListSkeleton.Bar class="aspect-square h-auto rounded-xl" />
                <ListSkeleton.Bar class="aspect-square h-auto rounded-xl" />
                <ListSkeleton.Bar class="aspect-square h-auto rounded-xl" />
                <ListSkeleton.Bar class="aspect-square h-auto rounded-xl" />
              </div>
            </ListSkeleton.Root>
          </Match>
        </Switch>
      </div>
    </main>
  );
}

export const ProjectDexRouteView = withAuth(() => {
  usePageViewTracking('project-dex');
  return <ProjectDex />;
});
