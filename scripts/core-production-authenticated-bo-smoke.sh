#!/usr/bin/env bash
set -euo pipefail

: "${PINO_PRODUCTION_SOURCE_PINO_BOOTSTRAP_FOUNDER_EMAIL:?Founder email custody source unavailable}"
: "${PINO_PRODUCTION_SOURCE_PINO_BOOTSTRAP_FOUNDER_PASSWORD:?Founder password custody source unavailable}"

input="${RUNNER_TEMP}/core-production-bo-smoke-input.json"
output="${RUNNER_TEMP}/core-production-bo-smoke-output.json"
log="${RUNNER_TEMP}/core-production-bo-smoke-wrangler.log"
bundle_dir="${RUNNER_TEMP}/core-production-bo-smoke-bundle"
local_date="$(TZ=Asia/Ho_Chi_Minh date +%F)"
pid=""
smoke_deadline=$((SECONDS + 45))
smoke_port="$(node -e 'const net=require("net");const s=net.createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close();});')"
[ -n "$smoke_port" ] || { echo "Could not allocate authenticated smoke loopback port." >&2; exit 20; }

cleanup() {
  if [ -n "$pid" ]; then
    kill "$pid" >/dev/null 2>&1 || true
    for _ in $(seq 1 5); do
      kill -0 "$pid" >/dev/null 2>&1 || break
      sleep 1
    done
  fi
  rm -f "$input"
}
trap cleanup EXIT

: "${GITHUB_REPOSITORY:?GitHub repository identity unavailable}"
: "${GITHUB_SHA:?Workflow source SHA unavailable}"
mkdir -p "$bundle_dir"
for bundle_file in pre-ga-production-verifier-worker.mjs pre-ga-production-verification.wrangler.jsonc; do
  timeout 5s gh api "/repos/${GITHUB_REPOSITORY}/contents/scripts/${bundle_file}?ref=${GITHUB_SHA}" --jq '.content' \
    | tr -d '\n' | base64 --decode > "$bundle_dir/$bundle_file" \
    || { echo "Could not materialize pinned authenticated smoke bundle at ${GITHUB_SHA}." >&2; exit 26; }
done

jq -n --arg founderEmail "$PINO_PRODUCTION_SOURCE_PINO_BOOTSTRAP_FOUNDER_EMAIL" \
  --arg founderPassword "$PINO_PRODUCTION_SOURCE_PINO_BOOTSTRAP_FOUNDER_PASSWORD" \
  --arg staffPassword "unused-core-release-smoke-password" \
  --arg runId "core-release-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}" --arg localDate "$local_date" \
  '{founderEmail:$founderEmail,founderPassword:$founderPassword,staffPassword:$staffPassword,runId:$runId,localDate:$localDate}' > "$input"
chmod 600 "$input"

npx --yes wrangler@4.147.0 dev --config "$bundle_dir/pre-ga-production-verification.wrangler.jsonc" --ip 127.0.0.1 --port "$smoke_port" > "$log" 2>&1 &
pid=$!
ready=0
for _ in $(seq 1 20); do
  [ "$SECONDS" -lt "$smoke_deadline" ] || break
  if ! kill -0 "$pid" >/dev/null 2>&1; then
    echo "Authenticated smoke Worker exited before readiness." >&2
    tail -100 "$log" >&2 || true
    exit 21
  fi
  code="$(curl -sS --connect-timeout 1 --max-time 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:${smoke_port}/ || true)"
  if [ "$code" = "404" ]; then ready=1; break; fi
  sleep 1
done
[ "$ready" -eq 1 ] || { echo "Authenticated smoke Worker did not become ready." >&2; tail -100 "$log" >&2 || true; exit 21; }

remaining=$((smoke_deadline - SECONDS))
[ "$remaining" -gt 0 ] || { echo "Authenticated smoke exceeded overall deadline before verification." >&2; exit 25; }
[ "$remaining" -le 20 ] || remaining=20
set +e
code="$(curl -sS --connect-timeout 2 --max-time "$remaining" -o "$output" -w '%{http_code}' -X POST http://127.0.0.1:${smoke_port}/prepare \
  -H 'content-type: application/json' --data-binary "@$input")"
rc=$?
set -e
[ "$rc" -eq 0 ] || { echo "Authenticated smoke transport failed." >&2; exit 22; }
[ "$code" = "200" ] || { echo "Authenticated Founder BO context smoke returned HTTP $code." >&2; exit 23; }
jq -e --arg founderEmail "$PINO_PRODUCTION_SOURCE_PINO_BOOTSTRAP_FOUNDER_EMAIL" '
  (.data.intakeEnabled == true or .data.intakeEnabled == false) and
  .data.boContextVerified == true and
  (.data.founderUserId | type == "string" and length > 0) and
  (.data.founderEmail | ascii_downcase) == ($founderEmail | ascii_downcase)
' "$output" >/dev/null \
  || { echo "Authenticated Founder BO context smoke returned malformed or unverified context." >&2; exit 24; }

echo "AUTHENTICATED_BO_CONTEXT_SMOKE: PASS"
