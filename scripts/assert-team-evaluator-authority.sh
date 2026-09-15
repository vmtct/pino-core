#!/usr/bin/env bash
set -euo pipefail
issue="${1:?Team release issue}"; run_id="${2:?Team release run}"; team_sha="${3:?Team SHA}"
repo=vmtct/pino-team-os; evaluator_repo=vmtct/pino-access-evaluator; worker=pino-access-evaluator
run="$(gh api "/repos/${repo}/actions/runs/${run_id}")"
jq -e --arg sha "$team_sha" '.head_sha==$sha and .path==".github/workflows/team-runtime-production-release.yml" and .event=="issues" and .run_attempt==1 and .status=="completed" and .conclusion=="success" and .actor.login=="vmtct" and .triggering_actor.login=="vmtct"' <<<"$run" >/dev/null
comments="$(gh api --paginate --slurp "/repos/${repo}/issues/${issue}/comments?per_page=100")"
terminal="$(jq -c --arg run "$run_id" '[.[][]|select(.user.login=="github-actions[bot]")|select(((.body//"")|startswith("TEAM_RUNTIME_PRODUCTION_RELEASE: **PASS**")) and ((.body//"")|contains("Workflow run: "+$run)) and ((.body//"")|contains("Workflow attempt: 1")))]|sort_by(.created_at)|last//empty' <<<"$comments")"
[ -n "$terminal" ] || { echo "Team PASS lacks evaluator-bearing exact-run receipt" >&2; exit 1; }
body="$(jq -r '.body | gsub("\\\\n"; "\n")' <<<"$terminal")"
evaluator_sha="$(sed -nE 's/^- Evaluator source:[[:space:]]*([0-9a-f]{40})[[:space:]]*$/\1/p' <<<"$body")"
version="$(sed -nE 's/^- Evaluator version:[[:space:]]*([0-9a-f-]{36})[[:space:]]*$/\1/p' <<<"$body")"
deployment="$(sed -nE 's/^- Evaluator deployment:[[:space:]]*([0-9a-f-]{36})[[:space:]]*$/\1/p' <<<"$body")"
[[ "$evaluator_sha" =~ ^[0-9a-f]{40}$ ]] && [[ "$version" =~ ^[0-9a-f-]{36}$ ]] && [[ "$deployment" =~ ^[0-9a-f-]{36}$ ]] || { echo "Team PASS evaluator identity incomplete" >&2; exit 1; }
main="$(git ls-remote "https://github.com/${evaluator_repo}.git" refs/heads/main | awk '{print $1}')"
[ "$main" = "$evaluator_sha" ] || { echo "Evaluator source no longer equals canonical main" >&2; exit 1; }
[ -n "${CF_ACCOUNT_ID:-}" ] && [ -n "${CLOUDFLARE_API_TOKEN:-}" ] || { echo "Cloudflare evaluator read authority unavailable" >&2; exit 1; }
api="https://api.cloudflare.com/client/v4"; auth=(-H "Authorization: Bearer ${CLOUDFLARE_API_TOKEN}")
live="$(curl -fsS "${api}/accounts/${CF_ACCOUNT_ID}/workers/scripts/${worker}/deployments" "${auth[@]}")"
[ "$(jq -r '.result.deployments[0].id//empty' <<<"$live")" = "$deployment" ] || { echo "Evaluator deployment drifted" >&2; exit 1; }
[ "$(jq -r '.result.deployments[0].versions[]?|select(.percentage==100)|.version_id//empty' <<<"$live" | head -1)" = "$version" ] || { echo "Evaluator version drifted" >&2; exit 1; }
version_detail="$(curl -fsS "${api}/accounts/${CF_ACCOUNT_ID}/workers/scripts/${worker}/versions/${version}" "${auth[@]}")"
script_etag="$(jq -r '.result.resources.script.etag//empty' <<<"$version_detail")"
[ -n "$script_etag" ] || { echo "Evaluator immutable script identity unavailable" >&2; exit 1; }
jq -nc --arg evaluatorSha "$evaluator_sha" --arg version "$version" --arg deployment "$deployment" --arg scriptEtag "$script_etag" '{evaluatorSha:$evaluatorSha,version:$version,deployment:$deployment,scriptEtag:$scriptEtag}'
