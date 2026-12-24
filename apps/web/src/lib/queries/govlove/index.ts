import { queryOptions, useQuery } from '@tanstack/solid-query';
import { z } from 'zod';
import { govloveKeys } from './keys';

const configuration = z.object({
  team_id: z.number().int().positive().nullable(),
  project_id: z.string().uuid().nullable(),
  govlove_url: z
    .string()
    .url()
    .refine((url) => {
      try {
        const parsed = new URL(url);
        return (
          parsed.protocol === 'https:' && !parsed.username && !parsed.password
        );
      } catch {
        return false;
      }
    }),
});

function configurationOptions() {
  return queryOptions({
    queryKey: govloveKeys.configuration.queryKey,
    queryFn: async ({ signal }) => {
      const response = await fetch('/govlove-integration/configuration', {
        signal,
        cache: 'no-store',
      });
      if (!response.ok)
        throw new Error('Integration configuration unavailable');
      return configuration.parse(await response.json());
    },
    retry: 1,
  });
}

export function useGovLoveConfigurationQuery() {
  return useQuery(configurationOptions);
}
