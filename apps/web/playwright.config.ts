import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.SOUL_TEST_WEB_PORT || 4173);

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  workers: 2,
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    headless: true,
    launchOptions: {
      executablePath: process.env.SOUL_BROWSER_EXECUTABLE,
      args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    },
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `npm run dev -- --host 127.0.0.1 --port ${port} --strictPort`,
    url: `http://127.0.0.1:${port}`,
    env: {
      VITE_BASEMAP_STYLE: process.env.SOUL_TEST_ONLINE ? 'https://tiles.openfreemap.org/styles/dark' : 'offline',
      VITE_SOUL_DEMO: process.env.SOUL_TEST_CLEAN === 'true' ? 'false' : 'true',
      VITE_SOUL_AUTH_REQUIRED: process.env.SOUL_TEST_AUTH || "",
      VITE_PHOTON_URL: '/geocoder/api/',
      VITE_SATELLITE_TILE_URL: process.env.SOUL_TEST_SATELLITE ? '/satellite-test/{z}/{x}/{y}.png' : '',
      VITE_SATELLITE_ATTRIBUTION: process.env.SOUL_TEST_SATELLITE ? '© Imagens sintéticas & licenciadas' : '',
      SOUL_API_PROXY: process.env.SOUL_TEST_INVENTORY ? process.env.SOUL_API_PROXY || 'http://127.0.0.1:8000' : 'http://127.0.0.1:19979',
    },
    timeout: 30_000,
  },
});
