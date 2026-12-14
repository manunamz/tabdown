import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  // Unit tests (*.test.js, node --test) share this folder.
  testDir: 'test',
  testMatch: '*.spec.js',
  timeout: 60_000,
  use: {
    baseURL: 'http://localhost:5540',
    launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] },
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 860 } } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: 'yarn dev',
    url: 'http://localhost:5540',
    reuseExistingServer: true,
  },
});
