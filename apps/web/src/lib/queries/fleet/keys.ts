import { createQueryKeys } from '@lukemorales/query-key-factory';

export const fleetKeys = createQueryKeys('fleet', {
  parts: (project: string, entry: string, offset: number) => [
    project,
    entry,
    offset,
  ],
  overview: null,
  job: (jobId: string) => [jobId],
});
