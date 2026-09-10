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
display="$(jq -r '.display_title // empty' <<<"$run")"
issue_number="$(sed -nE "s/^Workforce Team staging deploy #([1-9][0-9]*) @ ${team_sha}$/\1/p" <<<"$display")"
[ -n "$issue_number" ] || { echo "Team staging run is not bound to one canonical authorization issue" >&2; exit 1; }
issue="$(gh api "/repos/${repo}/issues/${issue_number}")"
jq -e '.state=="open" and .user.login=="vmtct" and .title=="[GPT] Workforce Team staging deploy"' <<<"$issue" >/dev/null
comments="$(gh api --paginate --slurp "/repos/${repo}/issues/${issue_number}/comments?per_page=100")"
terminal="$(jq -c --arg run "$run_id" '[.[][] | select(.user.login=="github-actions[bot]" and ((.body // "")|startswith("WORKFORCE_TEAM_STAGING_DEPLOY: PASS")) and ((.body // "")|contains("Trusted workflow run: " + $run)))] | sort_by(.created_at) | last // empty' <<<"$comments")"
[ -n "$terminal" ] || { echo "Team staging run lacks trusted terminal PASS receipt" >&2; exit 1; }
terminal_body="$(jq -r '.body // ""' <<<"$terminal")"
auth_hash="$(sed -nE 's/^[[:space:]]*Authorization body hash:[[:space:]]*([0-9a-f]{64})[[:space:]]*$/\1/p' <<<"$terminal_body")"
[[ "$auth_hash" =~ ^[0-9a-f]{64}$ ]] || { echo "Team staging receipt lacks exact authorization body hash" >&2; exit 1; }
live_body="$(jq -r '.body // ""' <<<"$issue")"
[ "$(printf '%s' "$live_body" | sha256sum | cut -d' ' -f1)" = "$auth_hash" ] || { echo "Team staging authorization body changed after PASS" >&2; exit 1; }
