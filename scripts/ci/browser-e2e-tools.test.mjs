import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import SafeReporter from "../../web/e2e/safe-reporter.ts";

const runFile = promisify(execFile);

const fakeDocker = `#!/usr/bin/env bash
set -euo pipefail
if [[ "$1" != compose ]]; then
  for last in "$@"; do :; done
  [[ "$last" == label=com.docker.compose.project=molotalk-e2e-* ]] || exit 81
  if [[ -f "$BROWSER_E2E_TEST_STATE" ]]; then
    [[ "$last" == "label=com.docker.compose.project=$(cat "$BROWSER_E2E_TEST_STATE")" ]] || exit 82
    echo test-resource
  fi
  exit 0
fi

for argument in "$@"; do
  case "$argument" in up|ps|down|exec) operation=$argument; break ;; esac
done
while [[ "$1" != -p ]]; do shift; done
project=$2
[[ "$project" == molotalk-e2e-* ]] || exit 83
case "$operation" in
  up)
    echo "$project" > "$BROWSER_E2E_TEST_STATE"
    echo "private setup output"
    if [[ "$BROWSER_E2E_TEST_MODE" == interrupted ]]; then exec sleep 60; fi
    ;;
  ps)
    [[ "$project" == "$(cat "$BROWSER_E2E_TEST_STATE")" ]] || exit 84
    echo '{"Service":"gateway","State":"running","Health":"healthy","Command":"secret-diagnostic","ExitCode":0}'
    echo '{"Service":"PRIVATE-TOKEN","State":"running","ExitCode":0}'
    ;;
  exec)
    [[ "$project" == "$(cat "$BROWSER_E2E_TEST_STATE")" ]] || exit 86
    ;;
  down)
    [[ "$project" == "$(cat "$BROWSER_E2E_TEST_STATE")" ]] || exit 85
    if [[ "$BROWSER_E2E_TEST_MODE" != cleanup ]]; then rm -- "$BROWSER_E2E_TEST_STATE"; fi
    ;;
esac
`;

const fakeNode = `#!/usr/bin/env bash
if [[ "$2" == ready && "$BROWSER_E2E_TEST_MODE" != missing-endpoint ]]; then exit 0; fi
exec "$BROWSER_E2E_TEST_NODE" "$@"
`;

const fakeNpm = `#!/usr/bin/env bash
echo 'Authorization: Bearer PRIVATE-TOKEN'
echo 'Test password: secret-diagnostic'
if [[ "$BROWSER_E2E_TEST_MODE" == matrix && "$MOLOTALK_E2E_PROFILE" == desktop ]]; then
  printf '%s\\n' 'browser reconnect failed 15ms' >> "$MOLOTALK_E2E_SUMMARY"
  exit 7
fi
if [[ "$BROWSER_E2E_TEST_MODE" == scenario ]]; then
  printf '%s\\n' 'browser reconnect failed 15ms' 'invalid report PRIVATE-TOKEN' >> "$MOLOTALK_E2E_SUMMARY"
  exit 7
fi
echo 'browser scenario ok 15ms' >> "$MOLOTALK_E2E_SUMMARY"
`;

async function fixture(t, mode, args = ["regression", "desktop"]) {
  const root = await mkdtemp(join(tmpdir(), "molotalk-browser-e2e-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await Promise.all(["bin", "deploy", "scripts/ci", "web/e2e"].map((path) => mkdir(join(root, path), { recursive: true })));
  const state = join(root, "resources");
  await Promise.all([
    ...["browser-e2e-tools.mjs", "run-browser-e2e.sh", "run-browser-e2e-profile.sh", "avatar-commit-retry.sql"].map((name) =>
      copyFile(new URL(name, import.meta.url), join(root, "scripts/ci", name))),
    copyFile(new URL("../../deploy/generate-gateway-certs.sh", import.meta.url), join(root, "deploy/generate-gateway-certs.sh")),
    copyFile(new URL("../../web/e2e/browser-report-ids.json", import.meta.url), join(root, "web/e2e/browser-report-ids.json")),
    writeFile(join(root, ".env.example"), "HTTPS_PORT=443\nMINIO_S3_PORT=9000\n"),
    writeFile(join(root, "bin/docker"), fakeDocker, { mode: 0o700 }),
    writeFile(join(root, "bin/node"), fakeNode, { mode: 0o700 }),
    writeFile(join(root, "bin/npm"), fakeNpm, { mode: 0o700 }),
    writeFile(join(root, "foreign-project"), "keep"),
  ]);
  const child = spawn("bash", ["scripts/ci/run-browser-e2e.sh", ...args], {
    cwd: root,
    env: {
      ...process.env,
      PATH: join(root, "bin") + delimiter + process.env.PATH,
      BROWSER_E2E_TEST_STATE: state,
      BROWSER_E2E_TEST_MODE: mode,
      BROWSER_E2E_TEST_NODE: process.execPath,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (chunk) => { output += chunk; });
  child.stderr.on("data", (chunk) => { output += chunk; });
  const closed = new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", resolve);
  });
  return {
    child,
    state,
    async result(expected = 1) {
      const code = await closed;
      const directory = join(root, "reports", "browser-e2e");
      const projects = (await readdir(directory)).filter((name) => name.startsWith("molotalk-e2e-"));
      assert.equal(projects.length, expected);
      const reports = await Promise.all(projects.map((name) => readFile(join(directory, name, "run.txt"), "utf8")));
      assert.doesNotMatch(output + reports.join("\n"), /PRIVATE-TOKEN|secret-diagnostic|private setup output/);
      assert.equal(await readFile(join(root, "foreign-project"), "utf8"), "keep");
      return { code, report: reports[0], reports };
    },
  };
}

test("missing loopback endpoint fails setup and cleans the owned Compose project", async (t) => {
  const run = await fixture(t, "missing-endpoint");
  const { code, report } = await run.result();
  assert.notEqual(code, 0);
  assert.match(report, /^stage setup failed /m);
  assert.doesNotMatch(report, /^stage scenario /m);
  assert.match(report, /^stage cleanup ok /m);
  await assert.rejects(stat(run.state), { code: "ENOENT" });
});

test("scenario failure survives cleanup and publishes only safe step and service fields", async (t) => {
  const run = await fixture(t, "scenario");
  const { code, report } = await run.result();
  assert.equal(code, 1);
  assert.match(report, /^stage setup ok /m);
  assert.match(report, /^browser reconnect failed 15ms$/m);
  assert.match(report, /^stage scenario failed /m);
  assert.match(report, /^service gateway running health=healthy exit=0$/m);
  assert.match(report, /^stage cleanup ok /m);
  await assert.rejects(stat(run.state), { code: "ENOENT" });
});

test("leftover resources after down fail an otherwise successful run", async (t) => {
  const run = await fixture(t, "cleanup");
  const { code, report } = await run.result();
  assert.notEqual(code, 0);
  assert.match(report, /^stage scenario ok /m);
  assert.match(report, /^stage cleanup failed /m);
});

test("matrix keeps both project reports when one profile fails", async (t) => {
  const run = await fixture(t, "matrix", ["regression", "all"]);
  const { code, reports } = await run.result(2);
  assert.notEqual(code, 0);
  assert.equal(reports.length, 2);
  assert.ok(reports.some((report) => /^stage scenario failed /m.test(report)));
  const root = join(run.state, "..");
  const matrix = (await readdir(join(root, "reports", "browser-e2e"))).find((name) => name.startsWith("matrix-"));
  assert.ok(matrix);
  const status = await readFile(join(root, "reports", "browser-e2e", matrix, "status.txt"), "utf8");
  assert.match(status, /^profile desktop failed$/m);
  assert.match(status, /^profile mobile ok$/m);
  assert.match(status, /^matrix failed$/m);
  assert.doesNotMatch(status, /PRIVATE-TOKEN|secret-diagnostic/);
});

for (const [signal, exitCode] of [["SIGTERM", 143], ["SIGINT", 130]]) {
  test(`${signal} during startup cancels the matrix and waits for project cleanup`, async (t) => {
    const run = await fixture(t, "interrupted", ["regression", "all"]);
    for (let attempt = 0; attempt < 50; attempt += 1) {
      if (await stat(run.state).then(() => true, () => false)) break;
      await delay(50);
    }
    assert.ok(await stat(run.state));
    assert.equal(run.child.kill(signal), true);
    const { code, report } = await run.result();
    assert.equal(code, exitCode);
    assert.match(report, /^stage setup failed /m);
    assert.match(report, /^stage cleanup ok /m);
    await assert.rejects(stat(run.state), { code: "ENOENT" });
  });
}

test("Playwright exposes only the profile selected for the Compose endpoint", async () => {
  const playwright = createRequire(import.meta.url).resolve("@playwright/test/cli");
  const args = [playwright, "test", "--config", "e2e/playwright.config.ts", "--list", "--reporter=list"];
  const runDir = join(tmpdir(), "molotalk-e2e.Abc12345");
  for (const [profile, other] of [["desktop", "mobile"], ["mobile", "desktop"]]) {
    const options = {
      cwd: fileURLToPath(new URL("../../web/", import.meta.url)),
      env: {
        ...process.env,
        MOLOTALK_E2E_BASE_URL: "https://localhost:45678",
        MOLOTALK_E2E_RESULT_DIR: join(runDir, "playwright"),
        MOLOTALK_E2E_SUMMARY: join(runDir, "browser-summary.txt"),
        MOLOTALK_E2E_BROWSER_PROJECT: profile,
      },
    };
    const { stdout } = await runFile(process.execPath, args, options);
    assert.ok(stdout.includes(`[${profile}]`));
    assert.ok(!stdout.includes(`[${other}]`));
    await assert.rejects(runFile(process.execPath, [...args, "--project", other], options), /Project\(s\).*not found/u);
  }
});

test("browser diagnostics keep an allowlisted scenario ID and discard free text", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "molotalk-browser-summary-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, "browser-summary.txt");
  const reporter = new SafeReporter({ path: file });
  const result = { status: "failed", annotations: [], duration: 100, errors: [new Error("PRIVATE-TOKEN")] };
  reporter.onTestEnd({ title: "secret-diagnostic", annotations: [{ type: "report-scenario", description: "account-confirmation" }] }, result);
  reporter.onTestEnd({ annotations: [{ type: "report-scenario", description: "PRIVATE-TOKEN" }] }, result);
  reporter.onEnd({ status: "failed", duration: 150 });
  const sanitized = "browser account-confirmation failed 100ms\nbrowser scenario failed 150ms\n";
  assert.equal(await readFile(file, "utf8"), sanitized);
  await writeFile(file, sanitized + "browser unapproved-id failed 10ms\nbrowser account-confirmation failed private-data\n");
  const tool = fileURLToPath(new URL("./browser-e2e-tools.mjs", import.meta.url));
  const { stdout } = await runFile(process.execPath, [tool, "browser", file]);
  assert.equal(stdout, sanitized);
});
