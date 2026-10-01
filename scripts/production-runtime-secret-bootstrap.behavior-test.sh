#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORKFLOW="$ROOT/.github/workflows/production-runtime-secret-bootstrap.yml"
JQ="${JQ_BIN:-$(command -v jq || true)}"
NODE_BIN="$(command -v node || true)"
NODE_DIR="${NODE_BIN%/*}"
[ -n "$JQ" ] || { echo "jq is required for production bootstrap behavioral tests" >&2; exit 1; }
[ -x "$NODE_BIN" ] || { echo "node is required for production bootstrap behavioral tests" >&2; exit 1; }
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
REQUIRED=(PARENT_PIN_PEPPER STAFF_PIN_PEPPER STAFF_PASSWORD_PEPPER PINO_BOOTSTRAP_FOUNDER_EMAIL PINO_BOOTSTRAP_FOUNDER_PASSWORD STAFF_REGISTRATION_PII_KEY PRACTICE_PUBLICATION_HMAC_KEY_V1 PANCAKE_WEBHOOK_TOKEN_V1)
SERVING="00000010-0000-0000-0000-000000000000"
CUSTODY_KEY="test-only-custody-attestation-key"
id() { printf '%08d-0000-0000-0000-000000000000\n' "$1"; }
test_custody_attestation() {
  local target="$1" ref="$2"
  CUSTODY_TARGET="$target" CUSTODY_REF="$ref" CUSTODY_ATTESTATION_HMAC_KEY="$CUSTODY_KEY" \
    node --input-type=module -e 'import {createHmac} from "node:crypto"; const chunks=[]; for await (const c of process.stdin) chunks.push(c); const v=Buffer.concat(chunks); const h=createHmac("sha256",process.env.CUSTODY_ATTESTATION_HMAC_KEY).update(process.env.CUSTODY_TARGET).update("\0").update(process.env.CUSTODY_REF).update("\0").update(v).digest("hex"); process.stdout.write(h.slice(0,32));'
}

make_fixture() {
  local dir="$1" scenario="$2"
  mkdir -p "$dir/bin" "$dir/state"
  : > "$dir/state/comments.jsonl"
  : > "$dir/state/statuses.jsonl"
  printf '0\n' > "$dir/state/write-count"
  printf '0\n' > "$dir/state/list-count"
  printf '0\n' > "$dir/state/status-id"
  : > "$dir/state/writes"
  : > "$dir/state/present-bindings"
  for target in "${REQUIRED[@]}"; do [ "$target" = "$TARGET" ] || printf '%s\n' "$target" >> "$dir/state/present-bindings"; done
  printf '%s\n' "$scenario" > "$dir/state/scenario"
  {
    printf 'CORE_SHA: %s\n' "$CORE_SHA"
    printf 'CONFIRM: SET_PRODUCTION_RUNTIME_SECRETS\n'
    for target in "${REQUIRED[@]}"; do
      ref="vault://production/${target}"; value="opaque-test-source-${target}"
      printf 'CUSTODY_REF_%s: %s\n' "$target" "$ref"
      printf 'CUSTODY_ATTESTATION_%s: %s\n' "$target" "$(printf '%s' "$value" | test_custody_attestation "$target" "$ref")"
    done
  } > "$dir/state/issue-body"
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
    "$jqbin" -cn --arg sha "$CORE_SHA" '{workflow_runs:[{id:7001,head_sha:$sha,status:"completed",conclusion:"success",created_at:"2026-09-07T11:59:00Z",run_started_at:"2026-09-07T11:59:00Z",updated_at:"2026-09-07T12:00:00Z"}]}'
    ;;
  */actions/workflows/production-runtime-secret-bootstrap.yml/runs?*)
    "$jqbin" -cn --arg sha "$CORE_SHA" '[{workflow_runs:[{id:12345,head_sha:$sha,event:"issues",actor:{login:"vmtct"},display_title:("Production runtime secret bootstrap #999 @ " + $sha),created_at:"2026-09-07T12:00:00Z",run_started_at:"2026-09-07T12:00:00Z",updated_at:"2026-09-07T12:00:30Z"}]}]'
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
case "$url" in
  */deployments)
    serving="$(cat "$state/serving")"
    "$jqbin" -cn --arg id "$serving" '{result:{deployments:[{versions:[{percentage:100,version_id:$id}]}]}}'
    ;;
  */settings)
    bindings="$("$jqbin" -R -s 'split("\n") | map(select(length>0) | {name:.,type:"secret_text"})' "$state/present-bindings")"
    "$jqbin" -cn --argjson bindings "$bindings" '{result:{bindings:$bindings}}'
    ;;
  */versions/*)
    bindings="$("$jqbin" -R -s 'split("\n") | map(select(length>0) | {name:.,type:"secret_text"})' "$state/present-bindings")"
    "$jqbin" -cn --argjson bindings "$bindings" '{result:{resources:{bindings:$bindings}}}'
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
  out="$state/version-list.jsonl"; : > "$out"
  number=0
  while IFS= read -r id; do
    [ -n "$id" ] || continue
    number=$((number+1)); tag=""; message=""
    if [ -f "$state/version-meta.tsv" ]; then
      row="$(awk -F '\t' -v id="$id" '$1==id {print; exit}' "$state/version-meta.tsv")"
      if [ -n "$row" ]; then IFS=$'\t' read -r _ tag message <<<"$row"; fi
    fi
    "$jqbin" -cn --arg id "$id" --argjson number "$number" --arg tag "$tag" --arg message "$message" '{id:$id,number:$number,annotations:(if $tag!="" then {"workers/tag":$tag,"workers/message":$message} else {} end)}' >> "$out"
  done < "$state/versions"
  "$jqbin" -s '.' "$out"
  exit 0
fi
if [ "${1:-}" = versions ] && [ "${2:-}" = secret ] && [ "${3:-}" = put ]; then
  target="${4:-}"; shift 4
  case "$target" in PARENT_PIN_PEPPER|STAFF_PIN_PEPPER|STAFF_PASSWORD_PEPPER|PINO_BOOTSTRAP_FOUNDER_EMAIL|PINO_BOOTSTRAP_FOUNDER_PASSWORD|STAFF_REGISTRATION_PII_KEY|PRACTICE_PUBLICATION_HMAC_KEY_V1|PANCAKE_WEBHOOK_TOKEN_V1) ;; *) echo "unexpected target $target" >&2; exit 94;; esac
  tag=""; message=""
  while [ "$#" -gt 0 ]; do case "$1" in --tag) tag="$2"; shift 2;; --message) message="$2"; shift 2;; *) shift;; esac; done
  cat >/dev/null
  writes=$(( $(cat "$state/write-count") + 1 )); printf '%s\n' "$writes" > "$state/write-count"
  printf '%s\n' "$target" >> "$state/writes"
  grep -Fxq "$target" "$state/present-bindings" || printf '%s\n' "$target" >> "$state/present-bindings"
  [ "$writes" -le 7 ] || { echo "secret written more than seven canonical steps" >&2; exit 95; }
  new_id="$(printf '%08d-0000-0000-0000-000000000000' "$((10+writes))")"
  { tail -n 9 "$state/versions"; printf '%s\n' "$new_id"; } > "$state/versions.next"; mv "$state/versions.next" "$state/versions"
  printf '%s\t%s\t%s\n' "$new_id" "$tag" "$message" >> "$state/version-meta.tsv"
  exit 0
fi
echo "unexpected wrangler command: $*" >&2; exit 96
NPX
  chmod +x "$dir/bin/npx"
}

run_step() {
  local dir="$1" with_source="$2"
  local source_env=() target
  for target in "${REQUIRED[@]}"; do
    if [ "$with_source" = yes ] || [ "$target" != "$TARGET" ]; then source_env+=("PINO_PRODUCTION_SOURCE_${target}=opaque-test-source-${target}"); fi
  done
  env \
    PATH="$dir/bin:$NODE_DIR:$HOME/bin:/usr/bin:/bin" JQ_BIN="$JQ" MOCK_STATE="$dir/state" \
    GITHUB_REPOSITORY="vmtct/pino-core" GITHUB_RUN_ID="12345" CORE_SHA="$CORE_SHA" ISSUE_NUMBER="$ISSUE_NUMBER" \
    OPERATION_HASH="$OPERATION_HASH" TERMINAL_CONTEXT="$TERMINAL_CONTEXT" CORE_WORKER="pino-core" CF_ACCOUNT_ID="acct" \
    CLOUDFLARE_API_TOKEN="test-token" CUSTODY_ATTESTATION_HMAC_KEY="$CUSTODY_KEY" "${source_env[@]}" bash "$STEP"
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
  [ "$(cat "$dir/state/writes")" = "$TARGET" ]
  assert_status "$dir" "$TERMINAL_CONTEXT" success
  assert_comment_contains "$dir" "PRODUCTION_RUNTIME_SECRET_BOOTSTRAP: PASS"
}
scenario_all_present_immutable() {
  local dir="$TMP/all-present"; make_fixture "$dir" all_present; write_fake_gh "$dir"; write_fake_curl "$dir"; write_fake_npx "$dir"
  printf '%s\n' "$TARGET" >> "$dir/state/present-bindings"
  run_step "$dir" no >/dev/null
  [ "$(cat "$dir/state/write-count")" -eq 0 ]
  assert_status "$dir" "$TERMINAL_CONTEXT" success
  assert_comment_contains "$dir" "Existing bindings were not rotated."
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
scenario_all_present_immutable
scenario_provenance_failure_recovery
scenario_out_of_band_hold
scenario_missing_source_prewrite_hold
printf 'production runtime secret bootstrap executable behavior: PASS (5 scenarios, existing-binding immutability and paginated recovery covered)\n'
