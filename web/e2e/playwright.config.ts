import { defineConfig } from "@playwright/test";
import { basename, dirname, isAbsolute, join } from "node:path";

const baseURL = process.env.MOLOTALK_E2E_BASE_URL ?? "";
const outputDir = process.env.MOLOTALK_E2E_RESULT_DIR;
const reportPath = process.env.MOLOTALK_E2E_SUMMARY;
const profile = process.env.MOLOTALK_E2E_BROWSER_PROJECT;
const temporaryDirectory = outputDir && isAbsolute(outputDir) && basename(outputDir) === "playwright"
  && /^molotalk-e2e\.[a-z0-9]{8}$/iu.test(basename(dirname(outputDir)))
  && reportPath === join(dirname(outputDir), "browser-summary.txt");
if (!/^https:\/\/localhost:[0-9]+$/u.test(baseURL) || new URL(baseURL).origin !== baseURL || !temporaryDirectory
  || (profile !== "desktop" && profile !== "mobile")) {
  throw new Error("Run npm run test:e2e from the repository root to start an isolated desktop or mobile Compose project.");
}

export default defineConfig({
  testDir: ".",
  testMatch: "**/*.e2e.ts",
  outputDir,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 125_000,
  expect: { timeout: 12_000 },
  reporter: [["./safe-reporter.ts", { path: reportPath! }]],
  projects: [{
    name: profile,
    use: profile === "desktop"
      ? { viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false }
      : { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  }],
  use: {
    baseURL,
    browserName: "chromium",
    ignoreHTTPSErrors: true,
    serviceWorkers: "block",
    actionTimeout: 10_000,
    navigationTimeout: 15_000,
    trace: "off",
    screenshot: "off",
    video: "off",
  },
});
