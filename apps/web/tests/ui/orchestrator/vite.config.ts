import { fileURLToPath } from 'node:url';
import { mergeConfig } from 'vite';
import base from '../auth/vite.config';

const root = fileURLToPath(new URL('.', import.meta.url));
export default mergeConfig(base, {
  root,
  cacheDir: root + '.vite',
  server: { port: 3024 },
});
