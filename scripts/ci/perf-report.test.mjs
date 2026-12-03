import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { assertThresholds, summarize } from "./perf-report.mjs";

const profile = JSON.parse(readFileSync(new URL("../../web/e2e/perf-profile.json", import.meta.url), "utf8"));
const requirements = readFileSync(new URL("../../docs/fs/non-functional.md", import.meta.url), "utf8");
const environment = { browser: "150.0.9000.5", os: "linux", arch: "x64", cpus: 4, revision: "a".repeat(40), rttMs: 1.99 };

function complete() {
  const rows = Object.entries(profile.scenarios).flatMap(([key, id]) => {
    const upper = profile.thresholdsMs[id];
    return Array.from({ length: key === "presence_crash" ? profile.crashSamples : profile.samples },
      () => ({ key, lower: upper - 2, upper }));
  });
  return [{ environment }, ...rows];
}

test("norms match all and only the nine approved values", () => {
  assert.doesNotThrow(() => assertThresholds(profile, requirements));
  assert.throws(() => assertThresholds(profile, requirements.replace("250 мс", "251 мс")));
});

test("the upper bound at the threshold is confirmed", () => {
  assert.equal(summarize(profile, complete(), 0, "--enforce").result, "confirmed");
  assert.equal(summarize(profile, complete(), 0, "--enforce").blocked, false);
});

test("outliers and ambiguous observations cannot hide behind percentiles", () => {
  const rows = complete();
  const text = rows.filter(({ key }) => key === "text_recipient");
  Object.assign(text[0], { lower: 251, upper: 252 });
  Object.assign(text[1], { lower: 249, upper: 251 });
  const report = summarize(profile, rows, 0, "--report");
  const summary = report.scenarios.find(({ key }) => key === "text_recipient");
  assert.equal(summary.upperMs.p50, 250);
  assert.deepEqual(summary.exceeded, [[251, 252]]);
  assert.deepEqual(summary.uncertain, [[249, 251]]);
  assert.equal(report.blocked, false);
  assert.equal(summarize(profile, rows, 0, "--enforce").blocked, true);
});

test("an interrupted or incomplete run is distinguishable from measured excess", () => {
  const rows = complete().slice(0, -1);
  assert.equal(summarize(profile, rows, 137, "--report").result, "functional_failure");
  const report = summarize(profile, rows, 0, "--report");
  assert.equal(report.result, "thresholds_unconfirmed");
  assert.equal(report.scenarios.at(-1).missing, 1);
  assert.equal(summarize(profile, rows, 0, "--enforce").blocked, true);
});

test("malformed results fail in both modes and arbitrary fields are not published", () => {
  const secret = "private-fixture-marker";
  for (const mode of ["--report", "--enforce"]) {
    assert.throws(() => summarize(profile, [{ key: secret, lower: 0, upper: 1 }], 0, mode));
    assert.throws(() => summarize(profile, [{ key: "history_100", lower: 5, upper: 4 }], 0, mode));
    const rows = complete();
    rows[0] = { environment: { ...environment, private: secret } };
    rows[1].private = secret;
    assert.ok(!JSON.stringify(summarize(profile, rows, 0, mode)).includes(secret));
  }
});
