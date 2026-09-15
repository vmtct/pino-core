#!/usr/bin/env bash
set -euo pipefail
check_repo() {
  local repo="$1"; shift
  local workflow status runs
  for workflow in "$@"; do
    for status in queued in_progress; do
      runs="$(gh api "/repos/${repo}/actions/workflows/${workflow}/runs?status=${status}&per_page=100")"
      jq -e '[.workflow_runs[]?] | length==0' <<<"$runs" >/dev/null || {
        echo "Production mutation workflow ${repo}:${workflow} is ${status}; refusing cross-repo PRE_GA overlap" >&2
        exit 1
      }
    done
  done
}
check_repo vmtct/pino-team-os \
  team-runtime-production-release.yml production-release-recovery-watchdog.yml \
  access-sync-worker-secret.yml bo-manager-access-reconcile.yml \
  tos-google-idp-reconcile.yml tos-canonical-external-eval.yml access-control-recovery-watchdog.yml
check_repo vmtct/pino-web production-release.yml production-release-recovery-watchdog.yml \
  piner-production-release.yml piner-production-release-recovery-watchdog.yml
