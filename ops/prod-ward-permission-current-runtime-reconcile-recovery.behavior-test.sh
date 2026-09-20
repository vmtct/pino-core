#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORKFLOW="$ROOT/.github/workflows/prod-ward-permission-current-runtime-reconcile.yml"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
AUTHORITY_STEP="$TMP/authority-step.sh"
STATE_MACHINE="$TMP/state-machine.sh"

python3 - "$WORKFLOW" "$AUTHORITY_STEP" <<'PY'
from pathlib import Path
import sys
workflow=Path(sys.argv[1]).read_text()
step=workflow.index('      - name: Validate Founder authority and exact current main')
run=workflow.index('        run: |',step)
end=workflow.index('      - name: Verify exact reconcile implementation',run)
chunk=workflow[workflow.index('          set -euo pipefail',run):end]
lines=[line[10:] if line.startswith('          ') else line for line in chunk.splitlines()]
Path(sys.argv[2]).write_text('\n'.join(lines).rstrip()+'\n')
PY

python3 - "$WORKFLOW" "$STATE_MACHINE" <<'PY'
from pathlib import Path
import sys
workflow=Path(sys.argv[1]).read_text()
start='          check_authority || fail_before "Founder issue/current-main authority is not stable."'
end_needle='          comment "PROD_WARD_PERMISSION_CURRENT_RUNTIME_RECONCILE: **PASS**'
start_at=workflow.index(start)
end_start=workflow.index(end_needle,start_at)
end_at=workflow.index('\n',end_start)
chunk=workflow[start_at:end_at]
lines=[line[10:] if line.startswith('          ') else line for line in chunk.splitlines()]
Path(sys.argv[2]).write_text('\n'.join(lines)+'\n')
PY

B_SHA="bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
A_SHA="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
AUTH_ENV="$TMP/auth.env"
: > "$AUTH_ENV"
cat > "$TMP/authority-harness.sh" <<'EOF'
set -euo pipefail
GITHUB_RUN_ATTEMPT=1
GITHUB_REPOSITORY=vmtct/pino-core
ISSUE_NUMBER=999
EXPECTED_SERVING_SOURCE=f98f4b6dfc7aa710c0fae51d9da5143df2025db6
CF_API_TOKEN=test-cf
D1_TOKEN=test-d1
GITHUB_ENV="$AUTH_ENV"
ISSUE_BODY="CORE_SHA: $B_SHA
SERVING_CORE_SOURCE: $EXPECTED_SERVING_SOURCE
RECOVERY_EPOCH_SHA: $A_SHA
CONFIRM: RECOVER_WARD_PERMISSION_CURRENT_RUNTIME"
gh(){
  if [ "$1" = "api" ]; then printf '%s\n' "$B_SHA"; return 0; fi
  if [ "$1 $2" = "run list" ]; then
    local commit="" prev="" arg
    for arg in "$@"; do [ "$prev" = "--commit" ] && commit="$arg"; prev="$arg"; done
    printf '[{"headSha":"%s","status":"completed","conclusion":"success"}]\n' "$commit"
    return 0
  fi
  if [ "$1 $2" = "issue comment" ]; then return 0; fi
  return 90
}
git(){
  if [ "$1 $2" = "rev-parse HEAD" ]; then printf '%s\n' "$B_SHA"; return 0; fi
  if [ "$1 $2" = "merge-base --is-ancestor" ]; then [ "$3" = "$A_SHA" ] && [ "$4" = "$B_SHA" ]; return; fi
  return 91
}
source "$AUTHORITY_STEP"
grep -q "^EXECUTOR_SHA=$B_SHA$" "$GITHUB_ENV"
grep -q "^CORE_SHA=$A_SHA$" "$GITHUB_ENV"
grep -q '^RECOVERY_MODE=1$' "$GITHUB_ENV"
EOF
AUTH_ENV="$AUTH_ENV" B_SHA="$B_SHA" A_SHA="$A_SHA" AUTHORITY_STEP="$AUTHORITY_STEP" bash "$TMP/authority-harness.sh"

grep -Fq '[ "$(gh api "repos/${repo}/git/ref/heads/main" --jq '\''.object.sha'\'')" = "$EXECUTOR_SHA" ] || return 1' "$WORKFLOW"
grep -Fq 'if [ "$RECOVERY_MODE" = "1" ] && [ "$state" = "READY" ]; then' "$WORKFLOW"

cat > "$TMP/recovery-harness.sh" <<'EOF'
set -euo pipefail
: "${INITIAL_STATE:=READY_INTENT}"
: "${EXPECTED_EXIT:=0}"
TMP_STATE="$(mktemp)"
TMP_COMMENT="$(mktemp)"
: "${OPS_LOG:=$(mktemp)}"
printf '%s' "$INITIAL_STATE" > "$TMP_STATE"
EXECUTOR_SHA="bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
CORE_SHA="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
RECOVERY_MODE=1
EXPECTED_SERVING_SOURCE="f98f4b6dfc7aa710c0fae51d9da5143df2025db6"
EXPECTED_DEPLOYMENT_ID="df195b08-3c65-4d50-8fd3-2dcf26dc76f5"
EXPECTED_SERVING_VERSION="80898c37-e23f-4e31-a5d7-7989b6b83894"
SERVING_VERSION="$EXPECTED_SERVING_VERSION"
D1_TOKEN=test-token
d1_api=https://example.invalid/d1
comment(){ printf '%s\n' "$1" >> "$TMP_COMMENT"; }
fail_before(){ comment "FAIL_SAFE $1"; cat "$TMP_COMMENT"; exit 31; }
fail_after(){ comment "FAIL_REVIEW $1"; cat "$TMP_COMMENT"; exit 32; }
check_authority(){ return 0; }
check_serving(){ return 0; }
read_metrics(){ cat "$TMP_STATE"; }
classify_metrics(){ printf '%s\n' "$1"; }
npx(){
  printf '%s\n' "$*" >> "$OPS_LOG"
  case "$*" in
    *--intent) printf INTENT ;;
    *--update) printf UPDATE ;;
    *--audit) printf AUDIT ;;
    *) return 90 ;;
  esac
}
curl(){
  case "$*" in
    *INTENT*) echo unexpected-intent >&2; return 91 ;;
    *UPDATE*) printf AUDIT_PENDING > "$TMP_STATE" ;;
    *AUDIT*) printf COMPLETE > "$TMP_STATE" ;;
    *) return 92 ;;
  esac
  printf '%s\n200' '{"success":true,"result":[{"success":true,"meta":{"changes":1}}]}'
}
jq(){ return 0; }
EOF
cat "$STATE_MACHINE" >> "$TMP/recovery-harness.sh"
cat >> "$TMP/recovery-harness.sh" <<'EOF'
printf 'FINAL_STATE=%s\n' "$(cat "$TMP_STATE")"
EOF

OPS1="$TMP/ops-ready-intent"; : > "$OPS1"
OPS_LOG="$OPS1" INITIAL_STATE=READY_INTENT bash "$TMP/recovery-harness.sh" > "$TMP/ready-intent.out"
grep -q 'FINAL_STATE=COMPLETE' "$TMP/ready-intent.out"
! grep -q -- '--intent' "$OPS1"
grep -q -- '--update' "$OPS1"
grep -q -- '--audit' "$OPS1"

OPS2="$TMP/ops-audit-pending"; : > "$OPS2"
OPS_LOG="$OPS2" INITIAL_STATE=AUDIT_PENDING bash "$TMP/recovery-harness.sh" > "$TMP/audit-pending.out"
grep -q 'FINAL_STATE=COMPLETE' "$TMP/audit-pending.out"
! grep -q -- '--intent' "$OPS2"
! grep -q -- '--update' "$OPS2"
grep -q -- '--audit' "$OPS2"

OPS3="$TMP/ops-ready"; : > "$OPS3"
set +e
OPS_LOG="$OPS3" INITIAL_STATE=READY bash "$TMP/recovery-harness.sh" > "$TMP/ready.out" 2>&1
rc=$?
set -e
[ "$rc" -eq 31 ]
grep -q 'Recovery epoch has no exact immutable intent receipt' "$TMP/ready.out"
[ ! -s "$OPS3" ]

printf 'PASS prod-ward same-epoch recovery behavior\n'