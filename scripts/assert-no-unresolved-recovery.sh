#!/usr/bin/env bash
set -euo pipefail
scope="${1:-production}"; repo="${GITHUB_REPOSITORY:-vmtct/pino-core}"
[ "$repo" = "vmtct/pino-core" ] || { echo "Unexpected repository: $repo" >&2; exit 1; }
case "$scope" in
 production) specs=('core-production-release.yml|Core production release #|PINO_CORE_PRODUCTION_RELEASE|CORE_PRODUCTION_RELEASE' 'pre-ga-production-reset.yml|PRE_GA production reset #|PRE_GA_PRODUCTION_RESET|PRE_GA_PRODUCTION_RESET' 'pre-ga-production-local-auth-verification.yml|PRE_GA production local-auth verification #|PRE_GA_PRODUCTION_LOCAL_AUTH_VERIFICATION|PRE_GA_PRODUCTION_LOCAL_AUTH_VERIFICATION');;
 staging) specs=('pre-ga-staging-reset-rehearsal.yml|PRE_GA staging reset #|PRE_GA_STAGING_RESET|PRE_GA_STAGING_RESET');;
 *) echo "Unknown recovery scope: $scope" >&2; exit 1;;
esac
for spec in "${specs[@]}"; do
 IFS='|' read -r workflow display_prefix marker_prefix terminal_prefix <<<"$spec"
 runs="$(gh api --paginate --slurp "/repos/${repo}/actions/workflows/${workflow}/runs?event=issues&status=completed&per_page=100")"
 while IFS=$'\t' read -r run_id run_attempt conclusion display; do
  [ -n "$run_id" ] || continue; [ "$conclusion" != "success" ] || continue
  issue="$(sed -nE "s/^${display_prefix//\#/\\#}([1-9][0-9]*) @ [0-9a-f]{40}$/\\1/p" <<<"$display")"; [ -n "$issue" ] || continue
  comments="$(gh api --paginate --slurp "/repos/${repo}/issues/${issue}/comments?per_page=100")"
  marker="$(jq -c --arg p "$marker_prefix" --arg run "$run_id" --arg attempt "$run_attempt" '[.[][] | select(.user.login=="github-actions[bot]") | select(((.body//"")|startswith($p+": **RECOVERY_ARMED**")) and ((.body//"")|contains("Workflow run: "+$run)) and (((.body//"")|contains("Workflow attempt: "+$attempt)) or ($attempt=="1" and (((.body//"")|contains("Workflow attempt:"))|not))))] | last // empty' <<<"$comments")"
  [ -n "$marker" ] || continue
  resolved="$(jq -r --arg p "$terminal_prefix" --arg run "$run_id" --arg attempt "$run_attempt" '[.[][] | select(.user.login=="github-actions[bot]") | (.body//"") | select(contains("Workflow run: "+$run) or contains("Verifier run: "+$run)) | select(contains("Workflow attempt: "+$attempt) or ($attempt=="1" and (contains("Workflow attempt:")|not))) | select(startswith($p+": **WATCHDOG_RECOVERED**") or startswith($p+": **WATCHDOG_RECOVERY_CONFIRMED**") or startswith($p+": **RECOVERY_RESOLVED**") or (startswith($p+": **HOLD**") and contains("Time Travel rollback: PASS")) or (startswith($p+": **FAIL_SAFE**") and (contains("version was restored") or contains("baseline remained active"))))] | length' <<<"$comments")"
  [ "$resolved" -gt 0 ] || { echo "Unresolved recovery blocks ${scope} mutation: ${workflow} run ${run_id}/${run_attempt} issue #${issue}" >&2; exit 1; }
 done < <(jq -r --arg prefix "$display_prefix" '.[]?.workflow_runs[]? | select((.display_title//"")|startswith($prefix)) | [.id, (.run_attempt//1), (.conclusion//""), (.display_title//"")] | @tsv' <<<"$runs")
done
