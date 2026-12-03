import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const suites = new Set(["text", "profile", "group", "history", "presence", "presence_crash", "degradation"]);
const approved = JSON.parse(readFileSync(new URL("../../web/e2e/perf-profile.json", import.meta.url), "utf8"));
const fsRequirements = readFileSync(new URL("../../docs/fs/non-functional.md", import.meta.url), "utf8");

export function assertThresholds(profile, requirements) {
  const expected = {};
  for (const match of requirements.matchAll(/^\| (NF_Perf_\d+) \|[^\n]+?(\d+) (мс|секунд[а-я]*)(?=[\s.])/gmu)) {
    expected[match[1]] = Number(match[2]) * (match[3] === "мс" ? 1 : 1000);
  }
  if (Object.keys(expected).length !== 9 || Object.keys(profile.thresholdsMs).length !== 9 ||
      Object.entries(expected).some(([id, threshold]) => profile.thresholdsMs[id] !== threshold) ||
      new Set(Object.values(profile.scenarios)).size !== 9 ||
      Object.values(profile.scenarios).some((id) => !Object.hasOwn(expected, id))) {
    throw new Error("Profile differs from FS performance thresholds");
  }
}

function checkedEnvironment(raw) {
  const { browser, os, arch, cpus, revision, rttMs } = raw;
  if (!/^\d{2,3}\.\d+\.\d+\.\d+$/u.test(browser) || !["linux", "win32", "darwin"].includes(os)
      || !["x64", "arm64"].includes(arch) || !Number.isInteger(cpus) || cpus <= 0 || cpus > 4096
      || !/^(?:[a-f0-9]{40})?$/u.test(revision) || !Number.isFinite(rttMs) || rttMs < 0 || rttMs > 3000) {
    throw new Error("Invalid measurement environment");
  }
  return { browser, os, arch, cpus, revision: revision || null, rttMs: rounded(rttMs) };
}

const rounded = (value) => Math.round(value * 100) / 100;

export function summarize(profile, rows, browserStatus, policy) {
  if (!["--report", "--enforce"].includes(policy) || !Number.isInteger(browserStatus) || browserStatus < 0) {
    throw new Error("Invalid report policy");
  }
  let environment = null;
  const values = new Map(Object.keys(profile.scenarios).map((key) => [key, []]));
  for (const row of rows) {
    if (row && typeof row === "object" && Object.hasOwn(row, "environment")) {
      if (environment) throw new Error("Duplicate environment");
      environment = checkedEnvironment(row.environment);
      continue;
    }
    if (!row || !values.has(row.key) || !Number.isFinite(row.lower) || !Number.isFinite(row.upper)
        || row.lower < 0 || row.upper < row.lower || row.upper > 120_000) {
      throw new Error("Invalid browser observation");
    }
    values.get(row.key).push({ lower: row.lower, upper: row.upper });
  }
  const scenarios = Object.entries(profile.scenarios).map(([key, requirement]) => {
    const observations = values.get(key);
    const expected = key === "presence_crash" ? profile.crashSamples : profile.samples;
    if (observations.length > expected) throw new Error("Too many observations");
    const thresholdMs = profile.thresholdsMs[requirement];
    const exceeded = observations.filter(({ lower }) => lower > thresholdMs);
    const uncertain = observations.filter(({ lower, upper }) => lower <= thresholdMs && upper > thresholdMs);
    const upperBounds = observations.map(({ upper }) => upper).sort((a, b) => a - b);
    const at = (fraction) => rounded(upperBounds[Math.ceil(upperBounds.length * fraction) - 1]);
    return {
      key, requirement, thresholdMs, expected, observed: observations.length,
      passed: observations.length - exceeded.length - uncertain.length,
      exceeded: exceeded.map(({ lower, upper }) => [rounded(lower), rounded(upper)]),
      uncertain: uncertain.map(({ lower, upper }) => [rounded(lower), rounded(upper)]),
      missing: expected - observations.length,
      upperMs: upperBounds.length
        ? { min: rounded(upperBounds[0]), p50: at(0.5), p95: at(0.95), max: at(1) } : null,
    };
  });
  const validEnvironment = !!environment && !!environment.revision && environment.os === "linux";
  const passed = scenarios.every(({ missing, exceeded, uncertain }) => missing === 0 && !exceeded.length && !uncertain.length);
  const result = browserStatus ? "functional_failure" : passed ? "confirmed" : "thresholds_unconfirmed";
  const blocked = browserStatus !== 0 || (policy === "--enforce" && (!validEnvironment || !passed));
  return { profile: profile.id, mode: policy.slice(2), environment, result, blocked, scenarios };
}

function suiteResult(line) {
  const test = /^perf ([a-z_]+) (passed|failed|timedOut|interrupted|skipped) (\d{1,9})ms$/u.exec(line);
  const failure = /^perf failure_line ([a-z_]+) (\d{1,5})$/u.exec(line);
  if ((test && suites.has(test[1])) || (failure && suites.has(failure[1])) ||
      /^perf (?:run (?:passed|failed|timedout|interrupted)|setup_error(?:_line \d{1,5})?)$/u.test(line)) return line;
  return "";
}

function readOptional(path) {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return "";
    throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [input, output, policy, status] = process.argv.slice(2);
  try {
    assertThresholds(approved, fsRequirements);
    const rows = readOptional(join(input, "samples.json")).split("\n").filter(Boolean).map((line) => JSON.parse(line));
    const report = summarize(approved, rows, Number(status), policy);
    const diagnostics = readOptional(join(input, "summary.txt")).split("\n").map(suiteResult).filter(Boolean);
    const lines = [
      report.profile + " " + report.mode + " " + report.result,
      ...diagnostics,
      ...report.scenarios.map(({ key, requirement, thresholdMs, observed, expected, exceeded, uncertain, missing, upperMs }) =>
        [requirement, key, observed + "/" + expected, "threshold=" + thresholdMs + "ms",
          "exceeded=" + exceeded.length, "uncertain=" + uncertain.length, "missing=" + missing,
          "maxUpper=" + (upperMs?.max ?? "-")].join(" ")),
    ];
    if (report.environment) lines.splice(1, 0, JSON.stringify(report.environment));
    writeFileSync(join(output, "report.json"), JSON.stringify(report, null, 2) + "\n");
    writeFileSync(join(output, "report.txt"), lines.join("\n") + "\n");
    console.log(lines.join("\n"));
    process.exitCode = Number(report.blocked);
  } catch {
    writeFileSync(join(output, "report.txt"), "invalid perf report\n");
    console.error("invalid perf report");
    process.exitCode = 1;
  }
}
