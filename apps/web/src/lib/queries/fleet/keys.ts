import { createQueryKeys } from '@lukemorales/query-key-factory';

export const fleetKeys = createQueryKeys('fleet', {
  overview: null,
  job: (jobId: string) => [jobId],
});
