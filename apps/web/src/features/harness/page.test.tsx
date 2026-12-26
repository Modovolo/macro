import { cleanup, render, screen } from '@solidjs/testing-library';
import { err, ok } from 'neverthrow';
import { afterEach, expect, it, vi } from 'vitest';
import { HarnessRouteView } from './page';

const harness = vi.hoisted(() => vi.fn());
vi.mock('@queries/orchestration', () => ({ orchestration: { harness } }));
vi.mock('@core/context/user', () => ({ useUserId: () => () => 'user' }));
vi.mock('@components/app/split-layout/split-router/app-route-shell', () => ({
  withAuth: (view: unknown) => view,
}));

afterEach(() => {
  cleanup();
  harness.mockReset();
});

it.each([
  [err([{ code: 'CONFLICT' }]), 'Core operator grant'],
  [err([{ code: 'FORBIDDEN' }]), 'Core operator grant'],
  [err([{ code: 'NETWORK_ERROR' }]), 'Core connection'],
  [ok({ names: [] }), 'No applications'],
] as const)(
  'stops after an unsuccessful app list and explains recovery (%#)',
  async (result, message) => {
    harness.mockResolvedValueOnce(result);
    render(() => <HarnessRouteView />);
    expect((await screen.findByRole('alert')).textContent).toContain(message);
    expect(harness).toHaveBeenCalledTimes(1);
    expect(harness.mock.calls[0][0]).toEqual({ action: 'list' });
  }
);
