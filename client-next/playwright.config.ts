import { defineConfig, devices } from '@playwright/test';

// Two dev servers: the client as it is (project chromium), and the client with src/extension-samples in place of
// src/custom (project samples, tests in e2e/samples/, `npm run dev:samples`).
export default defineConfig({
  testDir: './e2e',
  use: { baseURL: 'http://localhost:5173' },
  projects: [
    { name: 'chromium', testIgnore: 'samples/**', use: { ...devices['Desktop Chrome'] } },
    { name: 'samples', testDir: './e2e/samples', use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:5174' } },
  ],
  webServer: [
    {
      command: 'npm run dev -- --strictPort',
      url: 'http://localhost:5173',
      reuseExistingServer: true,
    },
    {
      command: 'npm run dev:samples',
      url: 'http://localhost:5174',
      reuseExistingServer: true,
    },
  ],
});
