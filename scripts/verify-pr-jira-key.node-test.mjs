import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./verify-pr-jira-key.mjs", import.meta.url));
function run({ title = "", body = "", branch = "", created = "2026-10-19T08:00:00Z", event = "pull_request" } = {}) {
  return spawnSync(process.execPath, [script], {
    encoding: "utf8",
    env: {
      ...process.env,
      GITHUB_EVENT_NAME: event,
      PINO_PR_TITLE: title,
      PINO_PR_BODY: body,
      PINO_PR_HEAD_REF: branch,
      PINO_PR_CREATED_AT: created,
    },
  });
}

test("new Learning PR needs no feature-registry entry", () => {
  const result = run({ title: "feat(PAP-723): Mission", body: "Feature-Code: PLT-LEARNING" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /PAP-723/);
});
test("explicit Jira key works with unregistered metadata", () => {
  const result = run({ body: "Jira-Key: PAP-776\nFeature-Code: NOT-REGISTERED" });
  assert.equal(result.status, 0, result.stderr);
});
test("branch Jira key works", () => {
  const result = run({ branch: "dev/pap-776-jira-pr-gate" });
  assert.equal(result.status, 0, result.stderr);
});
test("new PR with no key is rejected", () => {
  const result = run({ title: "refactor: cleanup", body: "Feature-Code: PNR-WISH" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Jira-Key/);
});
test("unrelated Jira mentions are not a PR key", () => {
  const result = run({ body: "See PAP-723 in related notes" });
  assert.equal(result.status, 1);
});
test("older PRs are grandfathered", () => {
  const result = run({ created: "2026-10-18T23:59:59Z" });
  assert.equal(result.status, 0, result.stderr);
});
test("push event is outside PR check", () => {
  const result = run({ event: "push" });
  assert.equal(result.status, 0, result.stderr);
});
