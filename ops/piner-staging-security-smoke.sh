#!/usr/bin/env bash
set -euo pipefail

: "${CLOUDFLARE_API_TOKEN:?CLOUDFLARE_API_TOKEN is required}"
: "${CLOUDFLARE_ACCOUNT_ID:?CLOUDFLARE_ACCOUNT_ID is required}"
: "${EXPECTED_PREVIOUS_CONSUMER_VERSION:?EXPECTED_PREVIOUS_CONSUMER_VERSION is required}"

API="https://api.cloudflare.com/client/v4"
CONSUMER_WORKER="pino-web-piner-staging"
AUTH=(-H "Authorization: Bearer ${CLOUDFLARE_API_TOKEN}" -H "Content-Type: application/json")

active_version() {
  curl -fsS "${API}/accounts/${CLOUDFLARE_ACCOUNT_ID}/workers/scripts/${CONSUMER_WORKER}/deployments" "${AUTH[@]}" \
    | jq -r '.result.deployments[0].versions[]? | select(.percentage == 100) | .version_id // empty' \
    | head -1
}

close_ingress() {
  curl -fsS -X POST "${API}/accounts/${CLOUDFLARE_ACCOUNT_ID}/workers/scripts/${CONSUMER_WORKER}/subdomain" \
    "${AUTH[@]}" --data '{"enabled":false,"previews_enabled":false}' >/dev/null 2>&1 || true
}

old_version="$(active_version)"
[ "$old_version" = "$EXPECTED_PREVIOUS_CONSUMER_VERSION" ] || {
  echo "SECURITY_SMOKE=FAIL_SAFE"
  echo "REASON=staging consumer version drifted before security update"
  exit 1
}

echo "PREVIOUS_CONSUMER_VERSION=$old_version"

set +e
bash ops/piner-staging-consumer-smoke.sh
smoke_rc=$?
set -e

if [ "$smoke_rc" -ne 0 ]; then
  close_ingress
  current="$(active_version || true)"
  if [ -n "$current" ] && [ "$current" != "$old_version" ]; then
    config="${GITHUB_WORKSPACE}/pino-web/wrangler.piner-staging.generated.toml"
    if [ -f "$config" ]; then
      cd "${GITHUB_WORKSPACE}/pino-web"
      npx --yes wrangler@4.122.0 versions deploy "${old_version}@100%" --config "$config" -y >/dev/null 2>&1 || {
        echo "ROLLBACK=FAILED_BUT_INGRESS_CLOSED"
        exit "$smoke_rc"
      }
      close_ingress
      restored="$(active_version || true)"
      if [ "$restored" = "$old_version" ]; then
        echo "ROLLBACK=PASS"
      else
        echo "ROLLBACK=UNVERIFIED_BUT_INGRESS_CLOSED"
        exit "$smoke_rc"
      fi
    else
      echo "ROLLBACK=CONFIG_UNAVAILABLE_BUT_INGRESS_CLOSED"
    fi
  else
    echo "ROLLBACK=NOT_NEEDED"
  fi
  exit "$smoke_rc"
fi

new_version="$(active_version)"
[ -n "$new_version" ] || { echo 'SECURITY_SMOKE=FAIL_SAFE'; echo 'REASON=no active staging consumer after smoke'; exit 1; }
[ "$new_version" != "$old_version" ] || { echo 'SECURITY_SMOKE=FAIL_SAFE'; echo 'REASON=security candidate did not create a new active version'; exit 1; }

echo "SECURITY_SMOKE=PASS"
echo "PREVIOUS_CONSUMER_VERSION=$old_version"
echo "NEW_CONSUMER_VERSION=$new_version"
