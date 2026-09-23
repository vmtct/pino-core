#!/usr/bin/env bash
set -euo pipefail

: "${GITHUB_REPOSITORY:?GITHUB_REPOSITORY required}"
: "${ISSUE_NUMBER:?ISSUE_NUMBER required}"
: "${AUTH_BODY_HASH:?AUTH_BODY_HASH required}"
: "${CORE_SHA:?CORE_SHA required}"
: "${WEB_SHA:?WEB_SHA required}"
: "${CORE_STAGING_RUN_ID:?CORE_STAGING_RUN_ID required}"
: "${WEB_STAGING_RUN_ID:?WEB_STAGING_RUN_ID required}"
: "${CORE_STAGING_WORKER:?CORE_STAGING_WORKER required}"
: "${CORE_STAGING_DEPLOYMENT_ID:?CORE_STAGING_DEPLOYMENT_ID required}"
: "${CORE_STAGING_VERSION_ID:?CORE_STAGING_VERSION_ID required}"
: "${CORE_STAGING_DEPLOYMENT_MARKER:?CORE_STAGING_DEPLOYMENT_MARKER required}"
: "${CLOUDFLARE_API_TOKEN:?CLOUDFLARE_API_TOKEN required}"
: "${CF_ACCOUNT_ID:?CF_ACCOUNT_ID required}"
: "${WEB_STAGING_URL:?WEB_STAGING_URL required}"

bash scripts/assert-live-issue-authority.sh "$GITHUB_REPOSITORY" "$ISSUE_NUMBER" "[GPT] Piner Open Studio live staging E2E" "$AUTH_BODY_HASH"
current_core_main="$(gh api "/repos/${GITHUB_REPOSITORY}/git/ref/heads/main" --jq '.object.sha')"
current_web_main="$(gh api "/repos/vmtct/pino-web/git/ref/heads/main" --jq '.object.sha')"
[ "$current_core_main" = "$CORE_SHA" ] || { echo "Core main drifted during Piner Open Studio journey" >&2; exit 1; }
[ "$current_web_main" = "$WEB_SHA" ] || { echo "Web main drifted during Piner Open Studio journey" >&2; exit 1; }

latest_core="$(gh api "/repos/${GITHUB_REPOSITORY}/actions/workflows/open-studio-core-staging-deploy.yml/runs?event=issues&status=success&per_page=20" --jq '[.workflow_runs[] | select(.run_attempt==1)] | sort_by(.created_at) | last | .id // empty')"
latest_web="$(gh api "/repos/vmtct/pino-web/actions/workflows/web-staging-deploy.yml/runs?event=issues&status=success&per_page=20" --jq '[.workflow_runs[] | select(.run_attempt==1)] | sort_by(.created_at) | last | .id // empty')"
[ "$latest_core" = "$CORE_STAGING_RUN_ID" ] || { echo "Core staging deploy receipt was superseded" >&2; exit 1; }
[ "$latest_web" = "$WEB_STAGING_RUN_ID" ] || { echo "Web staging deploy receipt was superseded" >&2; exit 1; }

curl -fsS --max-time 20 "$WEB_STAGING_URL/build-info.json" |
  jq -e --arg sha "$WEB_SHA" '.sha==$sha or .commit==$sha or .sourceSha==$sha' >/dev/null

api="https://api.cloudflare.com/client/v4"
auth=(-H "Authorization: Bearer ${CLOUDFLARE_API_TOKEN}" -H "Content-Type: application/json")
core_state="$(curl -fsS "${api}/accounts/${CF_ACCOUNT_ID}/workers/scripts/${CORE_STAGING_WORKER}/deployments" "${auth[@]}")"
jq -e '.success == true' <<<"$core_state" >/dev/null
core_deployment_id="$(jq -r '.result.deployments[0].id // empty' <<<"$core_state")"
core_marker="$(jq -r '.result.deployments[0].annotations["workers/message"] // empty' <<<"$core_state")"
mapfile -t core_versions < <(jq -r '.result.deployments[0].versions[]? | select(.percentage == 100) | .version_id // empty' <<<"$core_state")
[ "$core_deployment_id" = "$CORE_STAGING_DEPLOYMENT_ID" ] || { echo "Core staging deployment changed during Piner Open Studio journey" >&2; exit 1; }
[ "${#core_versions[@]}" -eq 1 ] && [ "${core_versions[0]}" = "$CORE_STAGING_VERSION_ID" ] || { echo "Core staging version changed during Piner Open Studio journey" >&2; exit 1; }
[ "$core_marker" = "$CORE_STAGING_DEPLOYMENT_MARKER" ] || { echo "Core staging marker changed during Piner Open Studio journey" >&2; exit 1; }

if [[ ! "$core_marker" =~ ^PINO_STAGING_RUNTIME_EVIDENCE:([0-9a-f]{40}):([0-9]+):([1-9][0-9]*):([0-9a-f-]{36})$ ]]; then
  echo "Core staging marker is not canonical runtime evidence" >&2
  exit 1
fi
[ "${BASH_REMATCH[1]}" = "$CORE_SHA" ] || { echo "Core staging marker SHA drifted" >&2; exit 1; }
[ "${BASH_REMATCH[2]}" = "$CORE_STAGING_RUN_ID" ] || { echo "Core staging marker run id drifted" >&2; exit 1; }
[ "${BASH_REMATCH[3]}" = "1" ] || { echo "Core staging marker attempt drifted" >&2; exit 1; }
