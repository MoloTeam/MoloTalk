import type { FullResult, Reporter, TestCase, TestError, TestResult } from "@playwright/test/reporter";
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const allowed = new Set(["text", "profile", "group", "history", "presence", "presence_crash", "degradation"]);

// Only known test names, status, duration and a source line leave the test process.
export default class PerfReporter implements Reporter {
  constructor(private readonly options: { path: string }) {
    mkdirSync(dirname(options.path), { recursive: true });
  }

  printsToStdio() { return true; }

  private record(line: string) {
    appendFileSync(this.options.path, line + "\n", { mode: 0o600 });
  }

  onTestEnd(test: TestCase, result: TestResult) {
    if (!allowed.has(test.title)) return;
    this.record(`perf ${test.title} ${result.status} ${Math.max(0, Math.round(result.duration))}ms`);
    const location = result.error?.location;
    if (location && Number.isSafeInteger(location.line)) this.record(`perf failure_line ${test.title} ${location.line}`);
  }

  onEnd(result: FullResult) {
    this.record(`perf run ${result.status}`);
  }

  onError(error: TestError) {
    const source = error.location?.line;
    this.record(source && Number.isSafeInteger(source) ? `perf setup_error_line ${source}` : "perf setup_error");
  }
}
