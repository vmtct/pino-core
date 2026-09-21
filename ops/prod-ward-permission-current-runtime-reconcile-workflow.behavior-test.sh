#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORKFLOW="$ROOT/.github/workflows/prod-ward-permission-current-runtime-reconcile.yml"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
STATE_MACHINE="$TMP/state-machine.sh"
HARNESS="$TMP/harness.sh"

python3 - "$WORKFLOW" "$STATE_MACHINE" <<'PY'
from pathlib import Path
import sys
workflow = Path(sys.argv[1]).read_text()
start = '          check_authority || fail_before "Founder issue/current-main authority is not stable."'
end_needle = '          comment "PROD_WARD_PERMISSION_CURRENT_RUNTIME_RECONCILE: **PASS**'
start_at = workflow.find(start)
end_start = workflow.find(end_needle, start_at)
end_at = workflow.find("\n", end_start)
if start_at < 0 or end_start < 0 or end_at <= start_at:
    raise SystemExit("state-machine tail not extractable")
chunk = workflow[start_at:end_at]
lines = [line[10:] if line.startswith("          ") else line for line in chunk.splitlines()]
Path(sys.argv[2]).write_text("\n".join(lines) + "\n")
PY

cat > "$HARNESS" <<'EOF'
set -euo pipefail
: "${FAIL_AUTH_CALL:=0}"
TMP_STATE="$(mktemp)"
TMP_COMMENT="$(mktemp)"
printf READY > "$TMP_STATE"
AUTH_CALLS=0
EXECUTOR_SHA="bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
RECOVERY_MODE=0
CORE_SHA="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
EXPECTED_SERVING_SOURCE="f98f4b6dfc7aa710c0fae51d9da5143df2025db6"
EXPECTED_DEPLOYMENT_ID="df195b08-3c65-4d50-8fd3-2dcf26dc76f5"
EXPECTED_SERVING_VERSION="80898c37-e23f-4e31-a5d7-7989b6b83894"
SERVING_VERSION="$EXPECTED_SERVING_VERSION"
D1_TOKEN="test-token"
d1_api="https://example.invalid/d1"
comment(){ printf '%s\n' "$1" >> "$TMP_COMMENT"; }
fail_before(){ comment "PROD_WARD_PERMISSION_CURRENT_RUNTIME_RECONCILE: **FAIL_SAFE**\n\n$1\n\nNo production mutation was attempted in this step."; cat "$TMP_COMMENT"; exit 31; }
fail_after(){ comment "PROD_WARD_PERMISSION_CURRENT_RUNTIME_RECONCILE: **FAIL_REVIEW**\n\n$1\n\nA bounded reconcile intent or permission-description update may already have been applied. Inspect read-only state before any retry."; cat "$TMP_COMMENT"; exit 32; }
check_authority(){
  AUTH_CALLS=$((AUTH_CALLS+1))
  if [ "$FAIL_AUTH_CALL" -gt 0 ] && [ "$AUTH_CALLS" -eq "$FAIL_AUTH_CALL" ]; then return 1; fi
  return 0
}
check_serving(){ return 0; }
read_metrics(){ cat "$TMP_STATE"; }
classify_metrics(){ printf '%s\n' "$1"; }
npx(){
  case "$*" in
    *--intent) printf INTENT ;;
    *--update) printf UPDATE ;;
    *--audit) printf AUDIT ;;
    *) return 90 ;;
  esac
}
curl(){
  case "$*" in
    *INTENT*) printf READY_INTENT > "$TMP_STATE" ;;
    *UPDATE*) printf AUDIT_PENDING > "$TMP_STATE" ;;
    *AUDIT*) printf COMPLETE > "$TMP_STATE" ;;
    *) return 91 ;;
  esac
  printf '%s\n200' '{"success":true,"result":[{"success":true,"meta":{"changes":1}}]}'
}
jq(){ return 0; }
EOF
cat "$STATE_MACHINE" >> "$HARNESS"
cat >> "$HARNESS" <<'EOF'
printf 'FINAL_STATE=%s\n' "$(cat "$TMP_STATE")"
printf 'COMMENT_LOG_START\n'
cat "$TMP_COMMENT"
EOF

bash -n "$HARNESS"

FAIL_AUTH_CALL=0 bash "$HARNESS" > "$TMP/success.out"
grep -q 'FINAL_STATE=COMPLETE' "$TMP/success.out"
grep -q 'PROD_WARD_PERMISSION_CURRENT_RUNTIME_RECONCILE: \*\*PASS\*\*' "$TMP/success.out"
! grep -Eq 'FAIL_(SAFE|REVIEW)' "$TMP/success.out"

set +e
FAIL_AUTH_CALL=3 bash "$HARNESS" > "$TMP/failure.out" 2>&1
rc=$?
set -e
[ "$rc" -eq 32 ]
grep -q 'PROD_WARD_PERMISSION_CURRENT_RUNTIME_RECONCILE: \*\*FAIL_REVIEW\*\*' "$TMP/failure.out"
grep -q 'Founder authority drifted immediately before metadata reconcile' "$TMP/failure.out"
! grep -q 'No production mutation was attempted in this step' "$TMP/failure.out"

ready_block="$(sed -n '/if \[ "$state" = "READY_INTENT" \]; then/,/^[[:space:]]*fi$/p' "$STATE_MACHINE")"
! grep -q 'fail_before' <<<"$ready_block"
! grep -Fq '\n            state="AUDIT_PENDING"' "$WORKFLOW"
grep -q '^[[:space:]]*state="AUDIT_PENDING"$' "$STATE_MACHINE"

printf 'PASS prod-ward current-runtime workflow behavior\n'
