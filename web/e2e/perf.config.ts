import { defineConfig } from "@playwright/test";
import { basename, dirname, isAbsolute, join } from "node:path";

// Конфигурация измерений NF_Perf (карточка R21). Запускается только из
// общего Compose-раннера, который создаёт изолированный проект.
const baseURL = process.env.MOLOTALK_E2E_BASE_URL ?? "";
const outputDir = process.env.MOLOTALK_E2E_RESULT_DIR;
const samples = process.env.MOLOTALK_PERF_SAMPLES;
const summary = process.env.MOLOTALK_PERF_SUMMARY;
const runDir = outputDir && isAbsolute(outputDir) && basename(outputDir) === "playwright"
  && /^molotalk-e2e\.[a-z0-9]{8}$/iu.test(basename(dirname(outputDir))) ? dirname(outputDir) : "";
if (!/^https:\/\/localhost:[0-9]+$/u.test(baseURL) || new URL(baseURL).origin !== baseURL || !runDir
  || samples !== join(runDir, "perf", "samples.json") || summary !== join(runDir, "perf", "summary.txt")) {
  throw new Error("Run npm run test:perf from the repository root to start the isolated Compose project.");
}

export default defineConfig({
  testDir: ".",
  testMatch: "**/*.perf.ts",
  outputDir,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 360_000,
  expect: { timeout: 12_000 },
  reporter: [["./perf-reporter.ts", { path: summary }]],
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
