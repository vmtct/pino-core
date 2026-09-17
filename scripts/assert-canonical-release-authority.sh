#!/usr/bin/env bash
set -euo pipefail
repo="${1:?repo}"; workflow="${2:?workflow}"; run_id="${3:?run}"; issue_number="${4:?issue}"; sha="${5:?sha}"; deployment_id="${6:?deployment}"; title="${7:?title}"; prefix="${8:?prefix}"; display_prefix="${9:?display_prefix}"
run="$(gh api "/repos/${repo}/actions/runs/${run_id}")"
jq -e --arg sha "$sha" --arg path ".github/workflows/${workflow}" '.head_sha==$sha and .path==$path and .event=="issues" and .run_attempt==1 and .status=="completed" and .conclusion=="success" and .actor.login=="vmtct" and .triggering_actor.login=="vmtct"' <<<"$run" >/dev/null
pages="$(gh api --paginate --slurp "/repos/${repo}/actions/workflows/${workflow}/runs?event=issues&per_page=100")"
latest="$(jq -r --arg sha "$sha" --arg prefix "$display_prefix" '[.[]?.workflow_runs[]? | select(.head_sha==$sha and .event=="issues" and .actor.login=="vmtct" and .conclusion!="skipped" and ((.display_title // "") | startswith($prefix)) and ((.display_title // "") | endswith(" @ " + $sha)))] | sort_by(.updated_at // .run_started_at // .created_at // "") | last | .id // empty' <<<"$pages")"
[ "$latest" = "$run_id" ] || { echo "Selected ${prefix} run is superseded by a newer same-SHA attempt" >&2; exit 1; }
issue="$(gh api "/repos/${repo}/issues/${issue_number}")"
jq -e --arg title "$title" '.state=="open" and .user.login=="vmtct" and .title==$title' <<<"$issue" >/dev/null
comments="$(gh api --paginate --slurp "/repos/${repo}/issues/${issue_number}/comments?per_page=100")"
terminal="$(jq -c --arg p "$prefix" '[.[][] | select(.user.login=="github-actions[bot]" and (((.body // "")|startswith($p + ": **PASS")) or ((.body // "")|startswith($p + ": **FAIL_SAFE")) or ((.body // "")|startswith($p + ": **REJECTED"))))] | sort_by(.created_at) | last // empty' <<<"$comments")"
[ -n "$terminal" ]
jq -e --arg p "$prefix" --arg sha "$sha" --arg dep "$deployment_id" --arg run "$run_id" '.body | startswith($p + ": **PASS") and contains("source: " + $sha) and contains("Deployment ID: " + $dep) and contains("Workflow run: " + $run) and contains("Workflow attempt: 1")' <<<"$terminal" >/dev/null
terminal_body="$(jq -r '.body | gsub("\\\\n"; "\n")' <<<"$terminal")"
auth_hash="$(sed -nE 's/^- Authorization body hash:[[:space:]]*([0-9a-f]{64})[[:space:]]*$/\1/p' <<<"$terminal_body")"
[[ "$auth_hash" =~ ^[0-9a-f]{64}$ ]] || { echo "Terminal release receipt lacks exact authorization body hash" >&2; exit 1; }
live_body="$(jq -r '.body // ""' <<<"$issue")"
live_hash="$(printf '%s' "$live_body" | sha256sum | cut -d' ' -f1)"
[ "$live_hash" = "$auth_hash" ] || { echo "Selected release authorization body changed after PASS" >&2; exit 1; }
