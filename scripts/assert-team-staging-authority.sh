#!/usr/bin/env bash
set -euo pipefail
run_id="${1:?run_id}"; team_sha="${2:?team_sha}"
repo="vmtct/pino-team-os"
main_sha="$(gh api "/repos/${repo}/git/ref/heads/main" --jq '.object.sha')"
[ "$main_sha" = "$team_sha" ] || { echo "Team staging source is no longer current Team main" >&2; exit 1; }
pages="$(gh api --paginate --slurp "/repos/${repo}/actions/workflows/workforce-team-staging-deploy.yml/runs?event=issues&per_page=100")"
latest="$(jq -r --arg sha "$team_sha" '[.[]?.workflow_runs[]? | select(.head_sha==$sha and .event=="issues" and .actor.login=="vmtct" and ((.display_title // "") | startswith("Workforce Team staging deploy #")) and ((.display_title // "") | endswith(" @ " + $sha)))] | sort_by(.updated_at // .run_started_at // .created_at // "") | last | .id // empty' <<<"$pages")"
[ "$latest" = "$run_id" ] || { echo "Selected Team staging run is superseded by a newer same-SHA attempt" >&2; exit 1; }
run="$(gh api "/repos/${repo}/actions/runs/${run_id}")"
jq -e --arg sha "$team_sha" '.head_sha==$sha and .run_attempt==1 and .status=="completed" and .conclusion=="success" and .event=="issues" and .actor.login=="vmtct" and .triggering_actor.login=="vmtct" and .path==".github/workflows/workforce-team-staging-deploy.yml"' <<<"$run" >/dev/null
