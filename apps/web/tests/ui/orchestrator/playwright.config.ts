import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';

const url = 'http://127.0.0.1:3024';
export default defineConfig({
  testMatch: '*.browser.e2e.ts',
  outputDir: './test-results',
  forbidOnly: !!process.env.CI,
  use: {
    baseURL: url,
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    },
  },
  webServer: {
    url,
    cwd: fileURLToPath(new URL('../../../', import.meta.url)),
    command:
      '../../node_modules/.bin/vite --config tests/ui/orchestrator/vite.config.ts',
  },
});
