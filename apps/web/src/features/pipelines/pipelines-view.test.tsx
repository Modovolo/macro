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
}));
const [viewer, setViewer] = createSignal('first-user');

vi.mock('@service-auth/client', () => ({
  authServiceClient: { listGithubWorkflowRuns: requests.list },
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
  }),
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
  setViewer('first-user');
  requests.list.mockReset();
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
  requests.list.mockImplementation(async (repository: string) =>
    repository === 'org/allowed'
      ? ok(data)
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

  fireEvent.click(screen.getByRole('button', { name: /Failures/ }));
  expect(await screen.findByRole('link', { name: /Deploy API/ })).toBeTruthy();
  expect(screen.queryByRole('link', { name: /Build web/ })).toBeNull();

  setViewer('second-user');
  expect(
    await screen.findByText('Add a repository to see its workflow runs.')
  ).toBeTruthy();
  expect(screen.queryByRole('link', { name: /Deploy API/ })).toBeNull();
});
