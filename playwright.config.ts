import { defineConfig } from "@playwright/test";

const baseURL = "http://localhost:1420";
const webkit = process.env.QUARRY_WEBKIT === "1";

export default defineConfig({
  testDir: "./dev",
  testMatch: "**/*.e2e.mjs",
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL,
    browserName: webkit ? "webkit" : "chromium",
    channel: webkit ? undefined : "chrome",
    headless: true,
    viewport: { width: 1480, height: 940 },
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "npm run dev",
    url: baseURL,
    timeout: 60_000,
    reuseExistingServer: !process.env.CI,
  },
});
