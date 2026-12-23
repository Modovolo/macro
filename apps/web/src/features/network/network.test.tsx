import { resetQueryAccountSession } from '@queries/auth/account-scope';
import { authKeys } from '@queries/auth/keys';
import { cleanup, fireEvent, render, screen } from '@solidjs/testing-library';
import { QueryClient, QueryClientProvider } from '@tanstack/solid-query';
import { err, ok } from 'neverthrow';
import { createSignal } from 'solid-js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NetworkRouteView } from './network';

const getNetworkStatus = vi.hoisted(() => vi.fn());
const [userId, setUserId] = createSignal('first');
let client: QueryClient;

vi.mock('@service-cognition/client', () => ({
  cognitionApiServiceClient: { getNetworkStatus },
}));
vi.mock('@queries/client', () => ({
  get queryClient() {
    return client;
  },
}));
vi.mock('@core/context/user', () => ({
  useUserId: () => userId,
  useIsAuthenticated: () => () => true,
}));
vi.mock('@app/observability/flow', () => ({ usePending: () => {} }));
vi.mock('@components/app/split-layout/split-router/app-route-shell', () => ({
  usePageViewTracking: () => {},
  withAuth: (view: unknown) => view,
}));

function report(name: string) {
  const device = { agent_id: 'agent', ip: null, device_type: null, mac: null };
  return ok({
    agents: [],
    devices: [
      { ...device, id: 'a', label: `${name} router` },
      { ...device, id: 'b', label: `${name} switch` },
      // Same identifier under another agent must not join the adjacency.
      { ...device, agent_id: 'other', id: 'b', label: `${name} unrelated` },
    ],
    edges: [{ agent_id: 'agent', source: 'a', target: 'b', label: 'uplink' }],
  });
}

async function signIn(id: string) {
  setUserId(id);
  await client.fetchQuery({
    queryKey: authKeys.userInfo.queryKey,
    staleTime: 0,
    queryFn: async () => ({ id, authenticated: true }),
  });
}

function mount() {
  render(() => (
    <QueryClientProvider client={client}>
      <NetworkRouteView />
    </QueryClientProvider>
  ));
}

const shown = () => document.body.textContent ?? '';
const refresh = () =>
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));

beforeEach(async () => {
  client = new QueryClient();
  getNetworkStatus.mockReset();
  await signIn('first');
});

afterEach(() => {
  cleanup();
  client.clear();
});

it('shows only the adjacent connections of the selected device', async () => {
  getNetworkStatus.mockResolvedValue(report('Lab'));
  mount();
  const device = await screen.findByRole('button', {
    name: /Lab router/,
  });
  fireEvent.click(device);

  expect(device.getAttribute('aria-pressed')).toBe('true');
  expect(shown()).toContain('→ To · uplink');

  fireEvent.click(screen.getByRole('button', { name: 'Lab switch' }));
  expect(shown()).toContain('← From · uplink');
});

it.each(['UNAUTHORIZED', 'FORBIDDEN', 'NETWORK_ERROR'])(
  'removes the previous report when a refresh fails with %s',
  async (code) => {
    getNetworkStatus.mockResolvedValueOnce(report('Secret'));
    mount();
    await vi.waitFor(() => expect(shown()).toContain('Secret router'));

    getNetworkStatus.mockResolvedValue(err([{ code, message: code }]));
    refresh();

    await screen.findByRole('alert');
    expect(shown()).not.toContain('Secret');
    expect(
      JSON.stringify(
        client
          .getQueryCache()
          .getAll()
          .map((q) => q.state.data)
      )
    ).not.toContain('Secret');
  }
);

it('drops the report and a late answer when the account changes', async () => {
  getNetworkStatus.mockResolvedValueOnce(report('First'));
  mount();
  await vi.waitFor(() => expect(shown()).toContain('First router'));

  const late = Promise.withResolvers<ReturnType<typeof report>>();
  getNetworkStatus.mockReturnValueOnce(late.promise);
  refresh();
  getNetworkStatus.mockResolvedValue(report('Second'));

  await resetQueryAccountSession();
  expect(shown()).not.toContain('First');

  await signIn('second');
  await vi.waitFor(() => expect(shown()).toContain('Second router'));
  late.resolve(report('First'));
  await late.promise;
  expect(shown()).not.toContain('First');
});

it('drops the report when the user changes without a new login', async () => {
  getNetworkStatus.mockResolvedValueOnce(report('First'));
  mount();
  await vi.waitFor(() => expect(shown()).toContain('First router'));

  getNetworkStatus.mockReturnValue(new Promise(() => {}));
  await signIn('second');

  expect(shown()).not.toContain('First');
});
