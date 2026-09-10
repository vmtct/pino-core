#!/usr/bin/env bash
set -euo pipefail
repo=vmtct/pino-team-os
for workflow in team-runtime-production-release.yml production-release-recovery-watchdog.yml; do
  for status in queued in_progress; do
    runs="$(gh api "/repos/${repo}/actions/workflows/${workflow}/runs?status=${status}&per_page=100")"
    jq -e '[.workflow_runs[]?] | length==0' <<<"$runs" >/dev/null || { echo "Team production mutation workflow ${workflow} is ${status}; refusing cross-repo verification overlap" >&2; exit 1; }
  done
done
