#!/usr/bin/env bash
set -euo pipefail
repo="${1:?repo}"; workflow="${2:?workflow}"; run_id="${3:?run}"; issue_number="${4:?issue}"; sha="${5:?sha}"; deployment_id="${6:?deployment}"; title="${7:?title}"; prefix="${8:?prefix}"; display_prefix="${9:?display_prefix}"
run="$(gh api "/repos/${repo}/actions/runs/${run_id}")"
expected_display="${display_prefix}${issue_number} @ ${sha}"
jq -e --arg sha "$sha" --arg path ".github/workflows/${workflow}" --arg display "$expected_display" '.head_sha==$sha and .path==$path and .display_title==$display and .event=="issues" and .run_attempt==1 and .status=="completed" and .conclusion=="success" and .actor.login=="vmtct" and .triggering_actor.login=="vmtct"' <<<"$run" >/dev/null
pages="$(gh api --paginate --slurp "/repos/${repo}/actions/workflows/${workflow}/runs?event=issues&per_page=100")"
latest="$(jq -r --arg sha "$sha" --arg prefix "$display_prefix" '[.[]?.workflow_runs[]? | select(.head_sha==$sha and .event=="issues" and .actor.login=="vmtct" and .conclusion!="skipped" and ((.display_title // "") | startswith($prefix)) and ((.display_title // "") | endswith(" @ " + $sha)))] | sort_by(.updated_at // .run_started_at // .created_at // "") | last | .id // empty' <<<"$pages")"
[ "$latest" = "$run_id" ] || { echo "Selected ${prefix} run is superseded by a newer same-SHA attempt" >&2; exit 1; }
issue="$(gh api "/repos/${repo}/issues/${issue_number}")"
jq -e --arg title "$title" '.state=="open" and .user.login=="vmtct" and .title==$title' <<<"$issue" >/dev/null
comments="$(gh api --paginate --slurp "/repos/${repo}/issues/${issue_number}/comments?per_page=100")"
terminal="$(jq -c --arg p "$prefix" '[.[][] | select(.user.login=="github-actions[bot]" and (((.body // "")|startswith($p + ": **PASS")) or ((.body // "")|startswith($p + ": **FAIL_SAFE")) or ((.body // "")|startswith($p + ": **REJECTED"))))] | sort_by(.created_at) | last // empty' <<<"$comments")"
[ -n "$terminal" ]
jq -e --arg p "$prefix" '.body | startswith($p + ": **PASS")' <<<"$terminal" >/dev/null
terminal_body="$(jq -r '.body | gsub("\\\\n"; "\n")' <<<"$terminal")"
case "$prefix" in
  CORE_PRODUCTION_RELEASE) source_label="Core source" ;;
  TEAM_RUNTIME_PRODUCTION_RELEASE) source_label="Team source" ;;
  WEB_PRODUCTION_RELEASE) source_label="Web source" ;;
  *) echo "Unsupported canonical release receipt prefix: ${prefix}" >&2; exit 1 ;;
esac
unique_field() {
  local label="$1" regex="$2"
  local -a values=()
  mapfile -t values < <(sed -nE "s/^- ${label}:[[:space:]]*(${regex})[[:space:]]*$/\\1/p" <<<"$terminal_body")
  [ "${#values[@]}" -eq 1 ] || { echo "Terminal release receipt must contain exactly one ${label}" >&2; exit 1; }
  printf '%s' "${values[0]}"
}
receipt_sha="$(unique_field "$source_label" '[0-9a-fA-F]{40}')"
receipt_dep="$(unique_field 'Deployment ID' '[0-9a-fA-F-]{36}')"
receipt_run="$(unique_field 'Workflow run' '[0-9]+')"
receipt_attempt="$(unique_field 'Workflow attempt' '[0-9]+')"
auth_hash="$(unique_field 'Authorization body hash' '[0-9a-f]{64}')"
[ "${receipt_sha,,}" = "${sha,,}" ] || { echo "Terminal release receipt source SHA mismatch" >&2; exit 1; }
[ "${receipt_dep,,}" = "${deployment_id,,}" ] || { echo "Terminal release receipt deployment mismatch" >&2; exit 1; }
[ "$receipt_run" = "$run_id" ] || { echo "Terminal release receipt run mismatch" >&2; exit 1; }
[ "$receipt_attempt" = "1" ] || { echo "Terminal release receipt attempt mismatch" >&2; exit 1; }
live_hash="$(jq -j '.body // ""' <<<"$issue" | sha256sum | cut -d' ' -f1)"
[ "$live_hash" = "$auth_hash" ] || { echo "Selected release authorization body changed after PASS" >&2; exit 1; }
