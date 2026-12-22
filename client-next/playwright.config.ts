import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

const use = (port: number) => ({ ...devices['Desktop Chrome'], baseURL: `http://localhost:${port}` });
const server = (script: string, port: number) => ({ command: `npm run ${script}`, url: `http://localhost:${port}`, reuseExistingServer: true });
// e2e/custom/ is the fork's: its own tests, against the client with src/custom/ and public/ as they are.
const fork = existsSync(new URL('./e2e/custom/', import.meta.url));

// Core's tests never run with src/custom/, which is the fork's, nor on the port of `npm run dev`, which serves it:
// project chromium has nothing registered, project samples (e2e/samples/) has src/extension-samples (see vite.config.ts).
export default defineConfig({
  testDir: './e2e',
  projects: [
    { name: 'chromium', testIgnore: ['samples/**', 'custom/**'], use: use(5175) },
    { name: 'samples', testDir: './e2e/samples', use: use(5174) },
    ...(fork ? [{ name: 'custom', testDir: './e2e/custom', use: use(5173) }] : []),
  ],
  webServer: [
    server('dev:product', 5175),
    server('dev:samples', 5174),
    ...(fork ? [server('dev -- --strictPort', 5173)] : []),
  ],
});
