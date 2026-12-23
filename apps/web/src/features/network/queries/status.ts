import {
  assertQueryAccount,
  type QueryAccount,
} from '@queries/auth/account-scope';
import {
  cognitionApiServiceClient,
  type NetworkStatus,
} from '@service-cognition/client';
import { useQuery } from '@tanstack/solid-query';

export type NetworkReport =
  | { kind: 'ready'; status: NetworkStatus }
  | { kind: 'denied' }
  | { kind: 'failed' };

export async function readNetworkReport(
  account: QueryAccount,
  signal: AbortSignal
): Promise<NetworkReport> {
  assertQueryAccount(account);
  const result = await cognitionApiServiceClient.getNetworkStatus(signal);
  assertQueryAccount(account);
  // Replace the cached report even on failure. TanStack otherwise retains the
  // previous successful data on refetch errors, including access denials.
  return result.match(
    (status): NetworkReport => ({ kind: 'ready', status }),
    (errors): NetworkReport => ({
      kind: errors.some(
        ({ code }) => code === 'UNAUTHORIZED' || code === 'FORBIDDEN'
      )
        ? 'denied'
        : 'failed',
    })
  );
}

export function useNetworkStatusQuery(account: QueryAccount) {
  return useQuery(() => ({
    queryKey: ['network', 'status', account.userId, account.session],
    queryFn: ({ signal }) => readNetworkReport(account, signal),
    staleTime: 0,
    gcTime: 0,
    refetchInterval: 15_000,
    refetchOnWindowFocus: 'always',
    retry: false,
    // Offline, fail and clear the report instead of pausing with it on screen.
    networkMode: 'always',
  }));
}
