import {
  projectIndex,
  projectManifest,
} from '@app/features/project-dex/core/manifest';
import { queryOptions, useQuery } from '@tanstack/solid-query';
import type { Accessor } from 'solid-js';
import { projectDexKeys } from './keys';

/**
 * The host's proxy serves the index here, behind its login. It is not part of
 * this app: the projects are private and this repository is not.
 */
const BASE = '/project-dex-data/';

/** The index changes only when someone regenerates it. */
const STALE_TIME = 5 * 60_000;

async function read(file: string, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(`${BASE}${file}.json`, {
    signal,
    // Ask whether it changed: the file keeps its name when regenerated.
    cache: 'no-cache',
  });
  if (!response.ok)
    throw new Error(`Project index answered ${response.status}`);

  return await response.json();
}

function indexQueryOptions() {
  return queryOptions({
    queryKey: projectDexKeys.index.queryKey,
    queryFn: async ({ signal }) =>
      projectIndex.parse(await read('index', signal)),
    staleTime: STALE_TIME,
    retry: 1,
  });
}

function manifestQueryOptions(id: string | undefined) {
  return queryOptions({
    queryKey: projectDexKeys.project(id ?? '').queryKey,
    queryFn: async ({ signal }) =>
      projectManifest.parse(await read(id ?? '', signal)),
    enabled: id !== undefined,
    staleTime: STALE_TIME,
    retry: 1,
  });
}

/** Which projects are indexed. */
export function useProjectIndexQuery() {
  return useQuery(indexQueryOptions);
}

/** Everything in one project; waits while no project is chosen. */
export function useProjectManifestQuery(id: Accessor<string | undefined>) {
  return useQuery(() => manifestQueryOptions(id()));
}

/** Where a picture named in a manifest (`dex/<project>/…`) is served. */
export function projectDexImageUrl(src: string): string {
  return BASE + src.replace(/^dex\//, '');
}
