const eventName = process.env.GITHUB_EVENT_NAME ?? "";
if (eventName !== "pull_request") {
  console.log("Jira PR identity skipped for non-PR event.");
  process.exit(0);
}
const title = process.env.PINO_PR_TITLE ?? "";
const branch = process.env.PINO_PR_HEAD_REF ?? "";
const body = (process.env.PINO_PR_BODY ?? "").replace(/\\n/g, "\n");
const created = Date.parse(process.env.PINO_PR_CREATED_AT ?? "");
const cutoff = Date.parse("2026-10-19T00:00:00Z");
const keyPattern = /\bPAP-[1-9][0-9]*\b/i;
const explicit = body.match(/^Jira-Key:\s*(PAP-[1-9][0-9]*)\s*$/im)?.[1];
const key = explicit ?? title.match(keyPattern)?.[0] ?? branch.match(keyPattern)?.[0];
if (key) {
  console.log("PR Jira key: " + key.toUpperCase());
  process.exit(0);
}
if (Number.isFinite(created) && created < cutoff) {
  console.log("PR predates Jira-key rollout; grandfathered.");
  process.exit(0);
}
console.error("PR must identify its Jira task (Jira-Key: PAP-123 or PAP key in title/branch).");
process.exit(1);
