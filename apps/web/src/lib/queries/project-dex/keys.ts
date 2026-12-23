import { createQueryKeys } from '@lukemorales/query-key-factory';

export const projectDexKeys = createQueryKeys('project-dex', {
  index: null,
  project: (id: string) => [id],
});
