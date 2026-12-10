import { defineConfig } from 'orval';

export default defineConfig({
  discord: {
    input: './openapi.json',
    output: {
      target: '../../apps/web/src/features/discord-archive/generated/api.ts',
      client: 'fetch',
      override: {
        fetch: { includeHttpResponseReturnType: false },
        mutator: {
          path: '../../apps/web/src/features/discord-archive/export-fetch.ts',
          name: 'exportFetch',
        },
      },
    },
  },
});
