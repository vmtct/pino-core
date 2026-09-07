#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORKFLOW="$ROOT/.github/workflows/production-runtime-secret-bootstrap.yml"
JQ="${JQ_BIN:-$(command -v jq || true)}"
[ -n "$JQ" ] || { echo "jq is required for production bootstrap behavioral tests" >&2; exit 1; }
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
STEP="$TMP/production-step.sh"
awk '
  $0 ~ /^      - name: Revalidate and materialize missing production secrets$/ { found=1; next }
  found && $0 ~ /^        run: \|$/ { run=1; next }
  run && $0 ~ /^      - name:/ { exit }
  run { sub(/^          /, ""); print }
' "$WORKFLOW" > "$STEP"
[ -s "$STEP" ] || { echo "failed to extract production mutation run block" >&2; exit 1; }
bash -n "$STEP"

CORE_SHA="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
ISSUE_NUMBER=999
OPERATION_HASH="bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
TERMINAL_CONTEXT="pino/psb/v1/${OPERATION_HASH}/t"
TARGET="PRACTICE_PUBLICATION_HMAC_KEY_V1"
SERVING="00000010-0000-0000-0000-000000000000"
id() { printf '%08d-0000-0000-0000-000000000000\n' "$1"; }

make_fixture() {
  local dir="$1" scenario="$2"
  mkdir -p "$dir/bin" "$dir/state"
  : > "$dir/state/comments.jsonl"
  : > "$dir/state/statuses.jsonl"
  printf '0\n' > "$dir/state/write-count"
  printf '0\n' > "$dir/state/list-count"
  printf '0\n' > "$dir/state/status-id"
  printf '0\n' > "$dir/state/secret-present"
  printf '%s\n' "$scenario" > "$dir/state/scenario"
  cat > "$dir/state/issue-body" <<BODY
CORE_SHA: ${CORE_SHA}
CONFIRM: SET_PRODUCTION_RUNTIME_SECRETS
CUSTODY_REF_${TARGET}: vault://production/${TARGET}
BODY
  printf '%s\n' "${SERVING}" > "$dir/state/serving"
  printf '%s\n' "$(for n in $(seq 1 10); do id "$n"; done)" > "$dir/state/versions"
}

write_fake_gh() {
  local dir="$1"
  cat > "$dir/bin/gh" <<'GH'
#!/usr/bin/env bash
set -euo pipefail
state="$MOCK_STATE"
jqbin="$JQ_BIN"
cmd="${1:-}"; shift || true
if [ "$cmd" = "issue" ] && [ "${1:-}" = "comment" ]; then
  shift; body=""
  while [ "$#" -gt 0 ]; do
    case "$1" in --body) body="$2"; shift 2;; *) shift;; esac
  done
  "$jqbin" -cn --arg body "$body" '{user:{login:"github-actions[bot]"},body:$body}' >> "$state/comments.jsonl"
  exit 0
fi
[ "$cmd" = "api" ] || { echo "unexpected gh command: $cmd" >&2; exit 90; }
method=GET; endpoint=""; jqexpr=""; paginate=0
fields=()
while [ "$#" -gt 0 ]; do
  case "$1" in
    --method) method="$2"; shift 2;;
    -f) fields+=("$2"); shift 2;;
    --jq) jqexpr="$2"; shift 2;;
    --paginate) paginate=1; shift;;
    -H) shift 2;;
    /*) endpoint="$1"; shift;;
    *) shift;;
  esac
done
if [ "$method" = POST ] && [[ "$endpoint" == */statuses/* ]]; then
  state_value=""; context=""; description=""; target_url=""
  for field in "${fields[@]}"; do
    key="${field%%=*}"; value="${field#*=}"
    case "$key" in state) state_value="$value";; context) context="$value";; description) description="$value";; target_url) target_url="$value";; esac
  done
  scenario="$(cat "$state/scenario")"
  if [ "$scenario" = provenance_fail_once ] && [ "$state_value" = success ] && [[ "$context" == */s/07 ]] && [ ! -f "$state/provenance-failed" ]; then
    touch "$state/provenance-failed"; exit 1
  fi
  sid=$(( $(cat "$state/status-id") + 1 )); printf '%s\n' "$sid" > "$state/status-id"
  "$jqbin" -cn --argjson id "$sid" --arg state "$state_value" --arg context "$context" --arg description "$description" --arg target_url "$target_url" \
    '{id:$id,state:$state,context:$context,description:$description,target_url:$target_url,updated_at:"2026-09-07T12:00:00Z",creator:{login:"github-actions[bot]",type:"Bot"}}' \
    >> "$state/statuses.jsonl"
  exit 0
fi
case "$endpoint" in
  */issues/999/comments?*)
    if [ "$paginate" -eq 1 ] && [ "$jqexpr" = '.[]' ]; then
      cat "$state/comments.jsonl"
    else
      tail -n 100 "$state/comments.jsonl" | "$jqbin" -s '.'
    fi
    ;;
  */commits/*/statuses?*) "$jqbin" -s '.' "$state/statuses.jsonl";;
  */issues/999)
    body="$(cat "$state/issue-body")"
    "$jqbin" -cn --arg body "$body" '{user:{login:"vmtct"},title:"[GPT] Production runtime secret bootstrap",state:"open",body:$body}'
    ;;
  */git/ref/heads/main)
    if [ -n "$jqexpr" ]; then printf '%s\n' "$CORE_SHA"; else "$jqbin" -cn --arg sha "$CORE_SHA" '{object:{sha:$sha}}'; fi
    ;;
  */commits/*/pulls)
    "$jqbin" -cn --arg sha "$CORE_SHA" '[{merged_at:"2026-09-07T00:00:00Z",base:{ref:"main"},merge_commit_sha:$sha}]'
    ;;
  */actions/workflows/ci.yml/runs?*)
    "$jqbin" -cn --arg sha "$CORE_SHA" '{workflow_runs:[{head_sha:$sha,conclusion:"success"}]}'
    ;;
  *) echo "unexpected gh api endpoint: $endpoint" >&2; exit 91;;
esac
GH
  chmod +x "$dir/bin/gh"
}
write_fake_curl() {
  local dir="$1"
  cat > "$dir/bin/curl" <<'CURL'
#!/usr/bin/env bash
set -euo pipefail
state="$MOCK_STATE"; jqbin="$JQ_BIN"; url=""
for arg in "$@"; do [[ "$arg" == http* ]] && url="$arg"; done
present="$(cat "$state/secret-present")"
case "$url" in
  */deployments)
    serving="$(cat "$state/serving")"
    "$jqbin" -cn --arg id "$serving" '{result:{deployments:[{versions:[{percentage:100,version_id:$id}]}]}}'
    ;;
  */settings)
    "$jqbin" -cn --argjson present "$present" '
      {result:{bindings:(
        ["PARENT_PIN_PEPPER","STAFF_PIN_PEPPER","STAFF_PASSWORD_PEPPER","PINO_BOOTSTRAP_FOUNDER_EMAIL","PINO_BOOTSTRAP_FOUNDER_PASSWORD","STAFF_REGISTRATION_PII_KEY"]
        | map({name:.,type:"secret_text"})
        + (if $present==1 then [{name:"PRACTICE_PUBLICATION_HMAC_KEY_V1",type:"secret_text"}] else [] end)
      )}}'
    ;;
  */versions/*)
    "$jqbin" -cn '{result:{resources:{bindings:[{name:"PRACTICE_PUBLICATION_HMAC_KEY_V1",type:"secret_text"}]}}}'
    ;;
  *) echo "unexpected curl URL: $url" >&2; exit 92;;
esac
CURL
  chmod +x "$dir/bin/curl"
}

write_fake_npx() {
  local dir="$1"
  cat > "$dir/bin/npx" <<'NPX'
#!/usr/bin/env bash
set -euo pipefail
state="$MOCK_STATE"; jqbin="$JQ_BIN"
[ "${1:-}" = wrangler ] || { echo "unexpected npx: $*" >&2; exit 93; }; shift
if [ "${1:-}" = versions ] && [ "${2:-}" = list ]; then
  count=$(( $(cat "$state/list-count") + 1 )); printf '%s\n' "$count" > "$state/list-count"
  scenario="$(cat "$state/scenario")"
  if [ "$scenario" = out_of_band ] && [ "$count" -ge 2 ] && [ "$(cat "$state/write-count")" -eq 0 ]; then
    { tail -n 9 "$state/versions"; printf '%s\n' '00000099-0000-0000-0000-000000000000'; } > "$state/versions.next"
    mv "$state/versions.next" "$state/versions"
  fi
  tag="$(cat "$state/tag" 2>/dev/null || true)"; message="$(cat "$state/message" 2>/dev/null || true)"; new_id="$(cat "$state/new-version" 2>/dev/null || true)"
  "$jqbin" -Rn --arg tag "$tag" --arg message "$message" --arg new_id "$new_id" '
    [inputs | select(length>0)] | to_entries | map({id:.value,number:(.key+1),annotations:(if .value==$new_id and $new_id!="" then {"workers/tag":$tag,"workers/message":$message} else {} end)})' < "$state/versions"
  exit 0
fi
if [ "${1:-}" = versions ] && [ "${2:-}" = secret ] && [ "${3:-}" = put ]; then
  target="${4:-}"; shift 4
  [ "$target" = "PRACTICE_PUBLICATION_HMAC_KEY_V1" ] || { echo "unexpected target $target" >&2; exit 94; }
  tag=""; message=""
  while [ "$#" -gt 0 ]; do case "$1" in --tag) tag="$2"; shift 2;; --message) message="$2"; shift 2;; *) shift;; esac; done
  cat >/dev/null
  writes=$(( $(cat "$state/write-count") + 1 )); printf '%s\n' "$writes" > "$state/write-count"
  [ "$writes" -eq 1 ] || { echo "secret written more than once" >&2; exit 95; }
  printf '1\n' > "$state/secret-present"
  new_id='00000011-0000-0000-0000-000000000000'
  { tail -n 9 "$state/versions"; printf '%s\n' "$new_id"; } > "$state/versions.next"; mv "$state/versions.next" "$state/versions"
  printf '%s\n' "$tag" > "$state/tag"; printf '%s\n' "$message" > "$state/message"; printf '%s\n' "$new_id" > "$state/new-version"
  exit 0
fi
echo "unexpected wrangler command: $*" >&2; exit 96
NPX
  chmod +x "$dir/bin/npx"
}

run_step() {
  local dir="$1" with_source="$2"
  local source_env=()
  [ "$with_source" = yes ] && source_env=("PINO_PRODUCTION_SOURCE_${TARGET}=opaque-test-source")
  env \
    PATH="$dir/bin:$HOME/bin:/usr/bin:/bin" JQ_BIN="$JQ" MOCK_STATE="$dir/state" \
    GITHUB_REPOSITORY="vmtct/pino-core" GITHUB_RUN_ID="12345" CORE_SHA="$CORE_SHA" ISSUE_NUMBER="$ISSUE_NUMBER" \
    OPERATION_HASH="$OPERATION_HASH" TERMINAL_CONTEXT="$TERMINAL_CONTEXT" CORE_WORKER="pino-core" CF_ACCOUNT_ID="acct" \
    CLOUDFLARE_API_TOKEN="test-token" "${source_env[@]}" bash "$STEP"
}

assert_status() {
  local dir="$1" context="$2" state_value="$3"
  "$JQ" -se --arg c "$context" --arg s "$state_value" 'map(select(.context==$c and .state==$s)) | length>=1' "$dir/state/statuses.jsonl" >/dev/null
}
assert_comment_contains() {
  local dir="$1" needle="$2"
  "$JQ" -se --arg n "$needle" 'map(select((.body//"")|contains($n))) | length>=1' "$dir/state/comments.jsonl" >/dev/null
}

scenario_happy_rolling_window() {
  local dir="$TMP/happy"; make_fixture "$dir" happy; write_fake_gh "$dir"; write_fake_curl "$dir"; write_fake_npx "$dir"
  run_step "$dir" yes >/dev/null
  [ "$(cat "$dir/state/write-count")" -eq 1 ]
  [ "$(wc -l < "$dir/state/versions")" -eq 10 ]
  [ "$(tail -n 1 "$dir/state/versions")" = "00000011-0000-0000-0000-000000000000" ]
  assert_status "$dir" "$TERMINAL_CONTEXT" success
  assert_comment_contains "$dir" "PRODUCTION_RUNTIME_SECRET_BOOTSTRAP: PASS"
}
scenario_provenance_failure_recovery() {
  local dir="$TMP/recovery"; make_fixture "$dir" provenance_fail_once; write_fake_gh "$dir"; write_fake_curl "$dir"; write_fake_npx "$dir"
  set +e; run_step "$dir" yes >/dev/null 2>&1; first_rc=$?; set -e
  [ "$first_rc" -ne 0 ]
  [ "$(cat "$dir/state/write-count")" -eq 1 ]
  assert_status "$dir" "pino/psb/v1/${OPERATION_HASH}/s/07" pending
  assert_status "$dir" "$TERMINAL_CONTEXT" failure
  for n in $(seq 1 100); do
    "$JQ" -cn --arg n "$n" '{user:{login:"vmtct"},body:("filler comment "+$n)}' >> "$dir/state/comments.jsonl"
  done
  [ "$(wc -l < "$dir/state/comments.jsonl")" -gt 100 ]
  run_step "$dir" yes >/dev/null
  [ "$(cat "$dir/state/write-count")" -eq 1 ]
  assert_status "$dir" "pino/psb/v1/${OPERATION_HASH}/s/07" success
  assert_status "$dir" "$TERMINAL_CONTEXT" success
}
scenario_out_of_band_hold() {
  local dir="$TMP/drift"; make_fixture "$dir" out_of_band; write_fake_gh "$dir"; write_fake_curl "$dir"; write_fake_npx "$dir"
  set +e; run_step "$dir" yes >/dev/null 2>&1; rc=$?; set -e
  [ "$rc" -ne 0 ]
  [ "$(cat "$dir/state/write-count")" -eq 0 ]
  assert_status "$dir" "$TERMINAL_CONTEXT" failure
  assert_comment_contains "$dir" "Unexpected out-of-band Worker version drift exists before mutation."
}
scenario_missing_source_prewrite_hold() {
  local dir="$TMP/source"; make_fixture "$dir" missing_source; write_fake_gh "$dir"; write_fake_curl "$dir"; write_fake_npx "$dir"
  set +e; run_step "$dir" no >/dev/null 2>&1; rc=$?; set -e
  [ "$rc" -ne 0 ]
  [ "$(cat "$dir/state/write-count")" -eq 0 ]
  assert_status "$dir" "$TERMINAL_CONTEXT" failure
  assert_comment_contains "$dir" "Authorized source mirror is unavailable for ${TARGET}."
}

scenario_happy_rolling_window
scenario_provenance_failure_recovery
scenario_out_of_band_hold
scenario_missing_source_prewrite_hold
printf 'production runtime secret bootstrap executable behavior: PASS (4 scenarios, paginated recovery covered)\n'
