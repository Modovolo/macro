/** @vitest-environment jsdom */

import type { GithubWorkflowRuns } from '@service-auth/generated/schemas';
import { cleanup, fireEvent, render, screen } from '@solidjs/testing-library';
import { QueryClient, QueryClientProvider } from '@tanstack/solid-query';
import { err, ok } from 'neverthrow';
import { type Component, createSignal } from 'solid-js';
import { afterEach, expect, it, vi } from 'vitest';
import { PipelinesRouteView } from './pipelines-view';

const requests = vi.hoisted(() => ({
  list: vi.fn(),
  repositories: vi.fn(),
}));
const [viewer, setViewer] = createSignal('first-user');

vi.mock('@service-auth/client', () => ({
  authServiceClient: {
    listGithubWorkflowRuns: requests.list,
    listGithubWorkflowRepositories: requests.repositories,
  },
}));
vi.mock('@core/context/user', () => ({ useUserId: () => viewer }));
vi.mock('@core/auth/authorize-github', () => ({ linkGithubAccount: vi.fn() }));
vi.mock('@app/observability/flow', () => ({ usePending: vi.fn() }));
vi.mock('@components/app/split-layout/split-router/app-route-shell', () => ({
  withAuth: (view: Component) => view,
  usePageViewTracking: vi.fn(),
}));
vi.mock('@queries/auth', () => ({
  useGithubLinkStatusQuery: () => ({
    isSuccess: true,
    data: { status: 'linked', userId: 'github-account' },
    refetch: async () => ({ data: { status: 'linked' } }),
  }),
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
  setViewer('first-user');
  requests.list.mockReset();
  requests.repositories.mockReset();
});

it('keeps successful runs visible beside an inaccessible repository without carrying them to another Macro account', async () => {
  localStorage.setItem(
    'macro:pipelines:repositories:first-user',
    JSON.stringify(['org/allowed', 'org/private'])
  );
  const data: GithubWorkflowRuns = {
    workflow_runs: [
      {
        id: 10,
        name: 'Build web',
        display_title: 'Update web build',
        run_number: 1,
        status: 'in_progress',
        head_branch: 'main',
        created_at: '2026-12-05T10:00:00Z',
        updated_at: '2026-12-05T10:01:00Z',
      },
      {
        id: 11,
        name: 'Deploy API',
        display_title: 'Release API',
        run_number: 2,
        status: 'completed',
        conclusion: 'failure',
        head_branch: 'release',
        created_at: '2026-12-05T09:00:00Z',
        updated_at: '2026-12-05T09:10:00Z',
      },
    ],
  };
  requests.list.mockImplementation(
    async (repository: string, _signal: AbortSignal, active: boolean) =>
      repository === 'org/allowed'
        ? ok({
            workflow_runs: data.workflow_runs.filter((run) =>
              active ? run.id === 10 : run.id === 11
            ),
          })
        : err([{ code: 'FORBIDDEN', message: 'Forbidden' }])
  );
  const queryClient = new QueryClient();
  render(() => (
    <QueryClientProvider client={queryClient}>
      <PipelinesRouteView />
    </QueryClientProvider>
  ));

  const active = await screen.findByRole('link', { name: /Build web/ });
  expect(active.getAttribute('href')).toBe(
    'https://github.com/org/allowed/actions/runs/10'
  );
  expect(
    await screen.findByText('Not accessible to your linked GitHub account.')
  ).toBeTruthy();
  expect(screen.getByText(/Checked .* ago/)).toBeTruthy();

  requests.list.mockImplementation(async (repository: string) =>
    err([
      repository === 'org/allowed'
        ? { code: 'SERVER_ERROR', message: 'GitHub stopped responding' }
        : { code: 'FORBIDDEN', message: 'Forbidden' },
    ])
  );
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  expect(await screen.findByText(/Showing results last checked/)).toBeTruthy();
  expect(screen.getByRole('link', { name: /Build web/ })).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: /Failures/ }));
  expect(await screen.findByRole('link', { name: /Deploy API/ })).toBeTruthy();
  expect(screen.queryByRole('link', { name: /Build web/ })).toBeNull();

  setViewer('second-user');
  expect(
    await screen.findByText('Add a repository to see its workflow runs.')
  ).toBeTruthy();
  expect(screen.queryByRole('link', { name: /Deploy API/ })).toBeNull();
});

it('finds a repository on another GitHub page and adds multiple selections without typing their names', async () => {
  requests.repositories.mockImplementation(async (page: number) =>
    ok(
      page === 1
        ? { repositories: ['Org/Frontend'], next_page: 2 }
        : { repositories: ['Org/Internal-api'], next_page: null }
    )
  );
  requests.list.mockResolvedValue(ok({ workflow_runs: [] }));

  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <PipelinesRouteView />
    </QueryClientProvider>
  ));
  expect(requests.repositories).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Add repositories' }));
  fireEvent.click(
    await screen.findByRole('checkbox', { name: 'org/frontend' })
  );
  fireEvent.input(screen.getByRole('searchbox'), {
    target: { value: 'internal' },
  });
  expect(
    await screen.findByText('No matches in the repositories loaded so far.')
  ).toBeTruthy();
  fireEvent.click(
    screen.getByRole('button', { name: 'Load more repositories' })
  );
  fireEvent.click(
    await screen.findByRole('checkbox', { name: 'org/internal-api' })
  );
  fireEvent.click(screen.getByRole('button', { name: 'Add selected (2)' }));
  expect(
    await screen.findByRole('button', { name: 'Remove org/frontend' })
  ).toBeTruthy();
  expect(
    await screen.findByRole('button', { name: 'Remove org/internal-api' })
  ).toBeTruthy();
});
