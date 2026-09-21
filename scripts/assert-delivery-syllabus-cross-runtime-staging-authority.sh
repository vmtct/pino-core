#!/usr/bin/env bash
set -euo pipefail

: "${GITHUB_REPOSITORY:?GITHUB_REPOSITORY required}"
: "${ISSUE_NUMBER:?ISSUE_NUMBER required}"
: "${AUTH_BODY_HASH:?AUTH_BODY_HASH required}"
: "${CORE_SHA:?CORE_SHA required}"
: "${TEAM_SHA:?TEAM_SHA required}"
: "${TEAM_STAGING_RUN_ID:?TEAM_STAGING_RUN_ID required}"
: "${TEAM_STAGING_WORKER:?TEAM_STAGING_WORKER required}"
: "${TEAM_STAGING_DEPLOYMENT_ID:?TEAM_STAGING_DEPLOYMENT_ID required}"
: "${TEAM_STAGING_VERSION_ID:?TEAM_STAGING_VERSION_ID required}"
: "${CORE_STAGING_WORKER:?CORE_STAGING_WORKER required}"
: "${CORE_STAGING_DEPLOYMENT_ID:?CORE_STAGING_DEPLOYMENT_ID required}"
: "${CORE_STAGING_VERSION_ID:?CORE_STAGING_VERSION_ID required}"
: "${CORE_STAGING_DEPLOYMENT_MARKER:?CORE_STAGING_DEPLOYMENT_MARKER required}"
: "${CORE_STAGING_DEPLOY_RUN_ID:?CORE_STAGING_DEPLOY_RUN_ID required}"
: "${CORE_STAGING_DEPLOY_RUN_ATTEMPT:?CORE_STAGING_DEPLOY_RUN_ATTEMPT required}"
: "${CLOUDFLARE_API_TOKEN:?CLOUDFLARE_API_TOKEN required}"
: "${CLOUDFLARE_ACCOUNT_ID:?CLOUDFLARE_ACCOUNT_ID required}"

bash scripts/assert-live-issue-authority.sh "$GITHUB_REPOSITORY" "$ISSUE_NUMBER" "[GPT] Delivery syllabus cross-runtime staging E2E" "$AUTH_BODY_HASH"
current_core_main="$(gh api "/repos/${GITHUB_REPOSITORY}/git/ref/heads/main" --jq '.object.sha')"
current_team_main="$(gh api "/repos/vmtct/pino-team-os/git/ref/heads/main" --jq '.object.sha')"
[ "$current_core_main" = "$CORE_SHA" ] || { echo "Core main drifted during Delivery syllabus Golden Journey" >&2; exit 1; }
[ "$current_team_main" = "$TEAM_SHA" ] || { echo "Team main drifted during Delivery syllabus Golden Journey" >&2; exit 1; }
bash scripts/assert-team-staging-authority.sh "$TEAM_STAGING_RUN_ID" "$TEAM_SHA"

api="https://api.cloudflare.com/client/v4"
auth=(-H "Authorization: Bearer ${CLOUDFLARE_API_TOKEN}" -H "Content-Type: application/json")
team_state="$(curl -fsS "${api}/accounts/${CLOUDFLARE_ACCOUNT_ID}/workers/scripts/${TEAM_STAGING_WORKER}/deployments" "${auth[@]}")"
jq -e '.success == true' <<<"$team_state" >/dev/null
team_deployment_id="$(jq -r '.result.deployments[0].id // empty' <<<"$team_state")"
team_message="$(jq -r '.result.deployments[0].annotations["workers/message"] // empty' <<<"$team_state")"
mapfile -t team_versions < <(jq -r '.result.deployments[0].versions[]? | select(.percentage == 100) | .version_id // empty' <<<"$team_state")
[ "$team_deployment_id" = "$TEAM_STAGING_DEPLOYMENT_ID" ] || { echo "Team staging deployment changed during Delivery syllabus Golden Journey" >&2; exit 1; }
[ "${#team_versions[@]}" -eq 1 ] && [ "${team_versions[0]}" = "$TEAM_STAGING_VERSION_ID" ] || { echo "Team staging version changed during Delivery syllabus Golden Journey" >&2; exit 1; }
[ "$team_message" = "Workforce staging ${TEAM_SHA} run ${TEAM_STAGING_RUN_ID}" ] || { echo "Team staging provenance marker changed during Delivery syllabus Golden Journey" >&2; exit 1; }

core_state="$(curl -fsS "${api}/accounts/${CLOUDFLARE_ACCOUNT_ID}/workers/scripts/${CORE_STAGING_WORKER}/deployments" "${auth[@]}")"
jq -e '.success == true' <<<"$core_state" >/dev/null
core_deployment_id="$(jq -r '.result.deployments[0].id // empty' <<<"$core_state")"
core_marker="$(jq -r '.result.deployments[0].annotations["workers/message"] // empty' <<<"$core_state")"
mapfile -t core_versions < <(jq -r '.result.deployments[0].versions[]? | select(.percentage == 100) | .version_id // empty' <<<"$core_state")
[ "$core_deployment_id" = "$CORE_STAGING_DEPLOYMENT_ID" ] || { echo "Core staging deployment changed during Delivery syllabus Golden Journey" >&2; exit 1; }
[ "${#core_versions[@]}" -eq 1 ] && [ "${core_versions[0]}" = "$CORE_STAGING_VERSION_ID" ] || { echo "Core staging version changed during Delivery syllabus Golden Journey" >&2; exit 1; }
[ "$core_marker" = "$CORE_STAGING_DEPLOYMENT_MARKER" ] || { echo "Core staging marker changed during Delivery syllabus Golden Journey" >&2; exit 1; }

if [[ ! "$CORE_STAGING_DEPLOYMENT_MARKER" =~ ^PINO_STAGING_RUNTIME_EVIDENCE:([0-9a-f]{40}):([0-9]+):([1-9][0-9]*):([0-9a-f-]{36})$ ]]; then
  echo "Core staging marker is not canonical runtime evidence" >&2
  exit 1
fi
[ "${BASH_REMATCH[1]}" = "$CORE_SHA" ] || { echo "Core staging marker SHA drifted" >&2; exit 1; }
[ "${BASH_REMATCH[2]}" = "$CORE_STAGING_DEPLOY_RUN_ID" ] || { echo "Core staging marker run id drifted" >&2; exit 1; }
[ "${BASH_REMATCH[3]}" = "$CORE_STAGING_DEPLOY_RUN_ATTEMPT" ] || { echo "Core staging marker attempt drifted" >&2; exit 1; }
core_run="$(gh api "/repos/${GITHUB_REPOSITORY}/actions/runs/${CORE_STAGING_DEPLOY_RUN_ID}")"
jq -e --arg sha "$CORE_SHA" --argjson attempt "$CORE_STAGING_DEPLOY_RUN_ATTEMPT" '.head_sha==$sha and .event=="issues" and .status=="completed" and .conclusion=="success" and .actor.login=="vmtct" and .triggering_actor.login=="vmtct" and .path==".github/workflows/open-studio-core-staging-deploy.yml" and .run_attempt==$attempt' <<<"$core_run" >/dev/null
