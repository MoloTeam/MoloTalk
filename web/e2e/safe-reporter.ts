import type { FullResult, Reporter, TestCase, TestResult, TestStep } from "@playwright/test/reporter";
import { appendFileSync } from "node:fs";
import reportIds from "../../scripts/ci/browser-e2e-report-ids.json" with { type: "json" };

const recordedSteps = new Set(reportIds.steps);
const recordedScenarios = new Set(reportIds.scenarios);

export default class SafeReporter implements Reporter {
  private readonly path: string;

  constructor({ path }: { path: string }) {
    this.path = path;
  }

  printsToStdio() { return true; }

  private record(line: string) {
    appendFileSync(this.path, line + "\n", { mode: 0o600 });
  }

  onStepEnd(_test: TestCase, _result: TestResult, step: TestStep) {
    if (step.category === "test.step" && recordedSteps.has(step.title)) {
      this.record(`browser ${step.title} ${step.error ? "failed" : "ok"} ${Math.max(0, Math.round(step.duration))}ms`);
    }
  }

  onTestEnd(test: TestCase, result: TestResult) {
    const scenario = test.annotations.find(({ type }) => type === "report-scenario")?.description;
    if (scenario && recordedScenarios.has(scenario)) {
      const status = {
        passed: "ok", skipped: "skipped", failed: "failed", timedOut: "failed", interrupted: "failed",
      }[result.status];
      this.record(`browser ${scenario} ${status} ${Math.max(0, Math.round(result.duration))}ms`);
    }
    const latency = result.annotations.find(({ type }) => type === "avatar-visibility-ms")?.description;
    if (latency && /^[0-9]{1,5}$/u.test(latency)) this.record(`browser avatar-visibility ok ${latency}ms`);
  }

  onEnd(result: FullResult) {
    this.record(`browser scenario ${result.status === "passed" ? "ok" : "failed"} ${Math.max(0, Math.round(result.duration))}ms`);
  }
}
