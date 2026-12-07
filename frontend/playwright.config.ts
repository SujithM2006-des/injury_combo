import { defineConfig, devices } from '@playwright/test'

// Browser tests: npm run e2e (from frontend/). They start their own backend on a throw-away SQLite
// database (e2e/server.py, port 8100) and the website on 5173 (the port the backend's CORS allows),
// so stop `npm run dev` first. Needs the Python packages from requirements.txt.
const API = 'http://127.0.0.1:8100'
const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3')

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  workers: 1, // one shared database: the tests run in order
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] }, testIgnore: /phone\.spec/ },
    { name: 'phone', use: { ...devices['Pixel 7'] }, testMatch: /phone\.spec/ },
  ],
  webServer: [
    {
      command: `${python} e2e/server.py`,
      url: `${API}/rehab/health`,
      timeout: 180_000,
      reuseExistingServer: false,
      stdout: 'pipe',
    },
    {
      command: 'npx vite --port 5173 --strictPort',
      url: 'http://localhost:5173',
      timeout: 120_000,
      reuseExistingServer: false,
      env: { VITE_API_BASE_URL: API },
    },
  ],
})
