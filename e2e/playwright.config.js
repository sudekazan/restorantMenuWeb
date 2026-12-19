import { fileURLToPath } from 'url';
import { defineConfig, devices } from '@playwright/test';
import {
  BACKEND_PORT,
  BACKEND_URL,
  ENCRYPTION_SECRET,
  FRONTEND_PORT,
  FRONTEND_URL,
  JWT_SECRET,
  MONGODB_URI,
  assertTestDatabase,
} from './support/config.js';

assertTestDatabase();

const backendDir = fileURLToPath(new URL('../backend', import.meta.url));
const frontendDir = fileURLToPath(new URL('../frontend', import.meta.url));
const isCI = !!process.env.CI;

export default defineConfig({
  testDir: './tests',
  globalSetup: './support/global-setup.js',
  // Testler aynı backend'i ve hız sınırlarını paylaşır; sıralı çalışmak daha öngörülebilir.
  workers: 1,
  fullyParallel: false,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: FRONTEND_URL,
    locale: 'tr-TR',
    timezoneId: 'Europe/Istanbul',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [
    {
      name: 'masaustu',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
    {
      // Telefon görünümü (375 px): yalnız @telefon etiketli testler
      name: 'telefon',
      grep: /@telefon/,
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 375, height: 812 },
        isMobile: true,
        hasTouch: true,
        deviceScaleFactor: 2,
      },
    },
  ],
  webServer: [
    {
      name: 'backend',
      command: 'node src/server.js',
      cwd: backendDir,
      url: `${BACKEND_URL}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: 'ignore',
      stderr: 'pipe',
      env: {
        // backend/.env okunmasın: dotenv bu (var olmayan) dosyaya bakar
        DOTENV_CONFIG_PATH: fileURLToPath(new URL('./.env.e2e-yok', import.meta.url)),
        NODE_ENV: 'test',
        IYZICO_MODE: 'mock',
        IYZICO_API_KEY: '',
        IYZICO_SECRET_KEY: '',
        PORT: String(BACKEND_PORT),
        MONGODB_URI,
        JWT_SECRET,
        ENCRYPTION_SECRET,
        API_BASE_URL: BACKEND_URL,
        PUBLIC_MENU_URL: `${FRONTEND_URL}/m`,
        CLIENT_URLS: FRONTEND_URL,
        STORAGE_DRIVER: 'local',
        UPLOAD_DIR: fileURLToPath(new URL('./.uploads', import.meta.url)),
        TRUST_PROXY: '1',
      },
    },
    {
      name: 'frontend',
      command: `npx vite --port ${FRONTEND_PORT} --strictPort`,
      cwd: frontendDir,
      url: FRONTEND_URL,
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: 'ignore',
      stderr: 'pipe',
      env: { VITE_BACKEND_URL: BACKEND_URL },
    },
  ],
});
