import { throwOnErr } from '@core/util/result';
import { queryClient } from '@queries/client';
import { cognitionApiServiceClient } from '@service-cognition/client';
import type {
  FleetOverview,
  GeneratedParts,
  PrintJob,
} from '@service-cognition/generated/schemas';
import {
  type Query,
  queryOptions,
  useMutation,
  useQuery,
} from '@tanstack/solid-query';
import type { Accessor } from 'solid-js';
import { fleetKeys } from './keys';

/** Each read opens a session with the fleet, so poll no faster than people look. */
const LIST_INTERVAL = 15_000;
const WORKING_INTERVAL = 4_000;
const IDLE_INTERVAL = 30_000;

/** Stages that change without anyone doing anything here. */
const MOVING: ReadonlySet<PrintJob['stage']> = new Set<PrintJob['stage']>([
  'received',
  'analyzing',
  'planning',
  'slicing',
  'sending',
  'printing',
  'unknown',
]);

function overviewInterval(query: Query<FleetOverview>) {
  return query.state.data?.status === 'connected' ? LIST_INTERVAL : false;
}

function jobInterval(query: Query<PrintJob>) {
  const stage = query.state.data?.stage;
  if (!stage || query.state.status === 'error') return IDLE_INTERVAL;

  return MOVING.has(stage) ? WORKING_INTERVAL : IDLE_INTERVAL;
}

function overviewQueryOptions() {
  return queryOptions({
    queryKey: fleetKeys.overview.queryKey,
    queryFn: ({ signal }) =>
      throwOnErr(() => cognitionApiServiceClient.getFleet(signal)),
    refetchInterval: overviewInterval,
    // Connecting finishes in another tab.
    refetchOnWindowFocus: 'always',
    retry: 1,
  });
}

function jobQueryOptions(jobId: string) {
  return queryOptions({
    queryKey: fleetKeys.job(jobId).queryKey,
    queryFn: ({ signal }) =>
      throwOnErr(() => cognitionApiServiceClient.getFleetJob(jobId, signal)),
    refetchInterval: jobInterval,
    retry: 1,
  });
}

/** The person's printers and print jobs, kept current while on screen. */
export function useFleetQuery() {
  return useQuery(overviewQueryOptions);
}

/** One print job, followed closely while it is moving. */
export function useFleetJobQuery(jobId: Accessor<string>) {
  return useQuery(() => jobQueryOptions(jobId()));
}

/** A read begun before the action must not write the old stage back. */
async function stopReading({ jobId }: { jobId: string }) {
  await queryClient.cancelQueries({
    queryKey: fleetKeys.job(jobId).queryKey,
  });
}

function showJob(job: PrintJob) {
  queryClient.setQueryData(fleetKeys.job(job.id).queryKey, job);
}

/** The fleet decides where a job stands, also after a refusal. */
async function rereadFleet() {
  await queryClient.invalidateQueries({ queryKey: fleetKeys._def });
}

async function sendJob(variables: { jobId: string; printerId: string }) {
  return await throwOnErr(() =>
    cognitionApiServiceClient.sendFleetJob(variables)
  );
}

async function startJob(variables: { jobId: string }) {
  return await throwOnErr(() =>
    cognitionApiServiceClient.startFleetJob(variables)
  );
}

async function cancelJob(variables: { jobId: string }) {
  return await throwOnErr(() =>
    cognitionApiServiceClient.cancelFleetJob(variables)
  );
}

/** Upload a sliced job to a printer. Nothing moves. */
export function useSendFleetJobMutation() {
  return useMutation(() => ({
    mutationFn: sendJob,
    onMutate: stopReading,
    onSuccess: showJob,
    onSettled: rereadFleet,
  }));
}

/** Start the print. Ask the person first: a machine moves. */
export function useStartFleetJobMutation() {
  return useMutation(() => ({
    mutationFn: startJob,
    onMutate: stopReading,
    onSuccess: showJob,
    onSettled: rereadFleet,
  }));
}

/** Stop a job that has not started printing. */
export function useCancelFleetJobMutation() {
  return useMutation(() => ({
    mutationFn: cancelJob,
    onMutate: stopReading,
    onSuccess: showJob,
    onSettled: rereadFleet,
  }));
}

export function useGeneratedParts(
  project: Accessor<string>,
  entry: Accessor<string>,
  offset: Accessor<number>
) {
  return useQuery<GeneratedParts>(() => {
    const args = [project(), entry(), offset()] as const;
    return {
      queryKey: fleetKeys.parts(...args).queryKey,
      queryFn: ({ signal }) =>
        throwOnErr(() =>
          cognitionApiServiceClient.getGeneratedParts(...args, signal)
        ),
      retry: false,
      refetchOnWindowFocus: 'always',
    };
  });
}

export function getGeneratedPartFile(meshId: string) {
  return throwOnErr(() =>
    cognitionApiServiceClient.getGeneratedPartFile(meshId)
  );
}

/** Each explicit submission makes one model request. Keep answers out of the query cache. */
export function usePartReview() {
  return useMutation(() => ({
    mutationFn: ({ meshId, question }: { meshId: string; question: string }) =>
      throwOnErr(() =>
        cognitionApiServiceClient.reviewPart(meshId, { question })
      ),
    retry: false,
    gcTime: 0,
  }));
}
