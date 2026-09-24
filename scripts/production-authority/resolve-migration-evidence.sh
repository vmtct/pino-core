#!/usr/bin/env bash
set -euo pipefail

repo=''
candidate=''
workflow=''
display_prefix=''
output_file=''
expected_file=''

while [[ $# -gt 0 ]]; do
  case "$1" in
    --repo) repo="$2"; shift 2 ;;
    --candidate) candidate="$2"; shift 2 ;;
    --workflow) workflow="$2"; shift 2 ;;
    --display-prefix) display_prefix="$2"; shift 2 ;;
    --output-file) output_file="$2"; shift 2 ;;
    --expected-file) expected_file="$2"; shift 2 ;;
    *) echo "MIGRATION_EVIDENCE_RESOLVER: HOLD Unknown argument $1" >&2; exit 1 ;;
  esac
done

fail(){ echo "MIGRATION_EVIDENCE_RESOLVER: HOLD $*" >&2; exit 1; }
[[ "$repo" == "vmtct/pino-core" ]] || fail "Repository is not canonical vmtct/pino-core."
[[ "$candidate" =~ ^[0-9a-f]{40}$ ]] || fail "Candidate SHA is invalid."
[[ -n "$workflow" && -n "$display_prefix" ]] || fail "Workflow and display prefix are required."
[[ "$(git rev-parse HEAD)" == "$candidate" ]] || fail "Resolver source checkout is not the exact candidate SHA."

tmp_root="${RUNNER_TEMP:-/tmp}/pino-migration-evidence-${GITHUB_RUN_ID:-local}-${RANDOM}"
mkdir -p "$tmp_root"
cleanup(){ rm -rf "$tmp_root"; }
trap cleanup EXIT

gh api "/repos/${repo}/actions/workflows/${workflow}" > "$tmp_root/workflow.json" || fail "Cannot resolve canonical migration workflow ${workflow}."
jq -e '.state=="active"' "$tmp_root/workflow.json" >/dev/null || fail "Canonical migration workflow ${workflow} is not active."

gh api "/repos/${repo}/git/trees/${candidate}?recursive=1" > "$tmp_root/candidate-tree.json" || fail "Cannot resolve candidate dependency tree."
candidate_fp_json="$(node scripts/production-authority/migration-evidence-fingerprint.mjs fingerprint --tree-file "$tmp_root/candidate-tree.json")" || fail "Cannot fingerprint candidate migration dependencies."
candidate_fp="$(jq -r '.fingerprint' <<<"$candidate_fp_json")"

collect_exact(){
  local sha="$1" label="$2"
  local runs_file="$tmp_root/${label}-runs.json"
  local effective_file="$tmp_root/${label}-effective.json"
  gh api "/repos/${repo}/actions/workflows/${workflow}/runs?event=issues&head_sha=${sha}&per_page=100" > "$runs_file" || fail "Cannot enumerate ${workflow} attempts for ${sha}."
  printf '{"runIds":[]}\n' > "$effective_file"
  while IFS= read -r candidate_run_id; do
    [[ -n "$candidate_run_id" ]] || continue
    local jobs_file="$tmp_root/${label}-candidate-${candidate_run_id}-jobs.json"
    gh api "/repos/${repo}/actions/runs/${candidate_run_id}/jobs?filter=latest&per_page=100" > "$jobs_file" || fail "Cannot inspect migration run ${candidate_run_id}."
    if jq -e '[.jobs[] | select(.name=="migrate" and (.started_at // "") != "")] | length >= 1' "$jobs_file" >/dev/null; then
      jq --argjson id "$candidate_run_id" '.runIds += [$id]' "$effective_file" > "$effective_file.tmp"
      mv "$effective_file.tmp" "$effective_file"
    fi
  done < <(jq -r '.workflow_runs[]?.id' "$runs_file")
  printf '%s|%s\n' "$runs_file" "$effective_file"
}

verify_exact(){
  local sha="$1" label="$2"
  local pair runs_file effective_file effective_count
  pair="$(collect_exact "$sha" "$label")"
  runs_file="${pair%%|*}"
  effective_file="${pair##*|}"
  effective_count="$(jq '.runIds | length' "$effective_file")"
  if [[ "$effective_count" -eq 0 ]]; then
    printf '%s|%s\n' "$runs_file" "$effective_file"
    return 10
  fi

  local selection run_id run_file jobs_file authority_file
  selection="$(node scripts/production-authority/migration-authority.mjs select \
    --candidate "$sha" \
    --display-prefix "$display_prefix" \
    --workflow-file "$tmp_root/workflow.json" \
    --runs-file "$runs_file" \
    --effective-runs-file "$effective_file")" || fail "Effective ${workflow} authority is not selectable for ${sha}."
  run_id="$(jq -r '.runId' <<<"$selection")"
  run_file="$tmp_root/${label}-selected-run.json"
  jobs_file="$tmp_root/${label}-selected-jobs.json"
  authority_file="$tmp_root/${label}-authority.json"
  gh api "/repos/${repo}/actions/runs/${run_id}" > "$run_file" || fail "Cannot resolve selected migration run ${run_id}."
  gh api "/repos/${repo}/actions/runs/${run_id}/jobs?filter=latest&per_page=100" > "$jobs_file" || fail "Cannot resolve selected migration jobs ${run_id}."
  node scripts/production-authority/migration-authority.mjs verify \
    --repo "$repo" \
    --candidate "$sha" \
    --workflow "$workflow" \
    --display-prefix "$display_prefix" \
    --workflow-file "$tmp_root/workflow.json" \
    --runs-file "$runs_file" \
    --effective-runs-file "$effective_file" \
    --run-file "$run_file" \
    --jobs-file "$jobs_file" > "$authority_file" || fail "Effective ${workflow} authority is not a terminal trusted PASS for ${sha}."
  printf '%s|%s|%s\n' "$runs_file" "$effective_file" "$authority_file"
}

current_pair="$(collect_exact "$candidate" current)"
current_runs="${current_pair%%|*}"
current_effective="${current_pair##*|}"
current_effective_count="$(jq '.runIds | length' "$current_effective")"
actual_file="$tmp_root/actual-evidence.json"

if [[ "$current_effective_count" -gt 0 ]]; then
  selection="$(node scripts/production-authority/migration-authority.mjs select \
    --candidate "$candidate" \
    --display-prefix "$display_prefix" \
    --workflow-file "$tmp_root/workflow.json" \
    --runs-file "$current_runs" \
    --effective-runs-file "$current_effective")" || fail "Current exact-SHA migration authority is not selectable."
  run_id="$(jq -r '.runId' <<<"$selection")"
  gh api "/repos/${repo}/actions/runs/${run_id}" > "$tmp_root/current-selected-run.json" || fail "Cannot resolve selected exact-SHA migration run."
  gh api "/repos/${repo}/actions/runs/${run_id}/jobs?filter=latest&per_page=100" > "$tmp_root/current-selected-jobs.json" || fail "Cannot resolve selected exact-SHA migration jobs."
  node scripts/production-authority/migration-authority.mjs verify \
    --repo "$repo" \
    --candidate "$candidate" \
    --workflow "$workflow" \
    --display-prefix "$display_prefix" \
    --workflow-file "$tmp_root/workflow.json" \
    --runs-file "$current_runs" \
    --effective-runs-file "$current_effective" \
    --run-file "$tmp_root/current-selected-run.json" \
    --jobs-file "$tmp_root/current-selected-jobs.json" > "$tmp_root/current-authority.json" || fail "Current exact-SHA migration attempt is effective but not a trusted terminal PASS."
  node scripts/production-authority/migration-evidence.mjs exact \
    --candidate "$candidate" \
    --fingerprint "$candidate_fp" \
    --authority-file "$tmp_root/current-authority.json" > "$actual_file"
else
  gh api "/repos/${repo}/commits/${candidate}" > "$tmp_root/candidate-commit.json" || fail "Cannot resolve candidate commit ancestry."
  parent_sha="$(jq -r '.parents[0].sha // empty' "$tmp_root/candidate-commit.json")"
  [[ "$parent_sha" =~ ^[0-9a-f]{40}$ ]] || fail "Candidate first parent is unavailable."

  set +e
  parent_result="$(verify_exact "$parent_sha" parent)"
  parent_rc=$?
  set -e
  [[ "$parent_rc" -eq 0 ]] || {
    [[ "$parent_rc" -eq 10 ]] && fail "No exact-SHA authority exists and first-parent migration authority is absent."
    exit "$parent_rc"
  }
  parent_authority="${parent_result##*|}"

  gh api "/repos/${repo}/git/trees/${parent_sha}?recursive=1" > "$tmp_root/parent-tree.json" || fail "Cannot resolve first-parent dependency tree."
  parent_fp_json="$(node scripts/production-authority/migration-evidence-fingerprint.mjs fingerprint --tree-file "$tmp_root/parent-tree.json")" || fail "Cannot fingerprint first-parent migration dependencies."
  parent_fp="$(jq -r '.fingerprint' <<<"$parent_fp_json")"

  node scripts/production-authority/migration-evidence.mjs carry \
    --candidate "$candidate" \
    --candidate-commit-file "$tmp_root/candidate-commit.json" \
    --candidate-fingerprint "$candidate_fp" \
    --source-fingerprint "$parent_fp" \
    --source-authority-file "$parent_authority" \
    --current-effective-runs-file "$current_effective" > "$actual_file"
fi

if [[ -n "$expected_file" ]]; then
  [[ -f "$expected_file" ]] || fail "Expected migration evidence file is missing."
  node scripts/production-authority/migration-evidence.mjs compare \
    --actual-file "$actual_file" \
    --expected-file "$expected_file" >/dev/null || fail "Migration evidence changed before traffic promotion."
fi

if [[ -n "$output_file" ]]; then
  cp "$actual_file" "$output_file"
fi
cat "$actual_file"
