#!/usr/bin/env bash
set -euo pipefail

: "${CLOUDFLARE_API_TOKEN:?CLOUDFLARE_API_TOKEN is required}"
: "${CLOUDFLARE_ACCOUNT_ID:?CLOUDFLARE_ACCOUNT_ID is required}"
: "${EXPECTED_PREVIOUS_CONSUMER_VERSION:?EXPECTED_PREVIOUS_CONSUMER_VERSION is required}"
: "${TARGET_CONSUMER_VERSION:?TARGET_CONSUMER_VERSION is required}"
: "${PINO_WEB_SHA:?PINO_WEB_SHA is required}"
: "${EXPECTED_CORE_VERSION:?EXPECTED_CORE_VERSION is required}"

API="https://api.cloudflare.com/client/v4"
AUTH=(-H "Authorization: Bearer ${CLOUDFLARE_API_TOKEN}" -H "Content-Type: application/json")
CONSUMER_WORKER="pino-web-piner-staging"
CORE_WORKER="pino-core-staging"
PRODUCTION_WEB_WORKER="pino-web"
CONSUMER_BASE="https://${CONSUMER_WORKER}.minhtri-van42.workers.dev"
changed=0
public=0

active_version() {
  local worker="$1"
  curl -fsS "${API}/accounts/${CLOUDFLARE_ACCOUNT_ID}/workers/scripts/${worker}/deployments" "${AUTH[@]}" \
    | jq -r '.result.deployments[0].versions[]? | select(.percentage == 100) | .version_id // empty' | head -1
}

set_subdomain() {
  local enabled="$1"
  curl -fsS -X POST "${API}/accounts/${CLOUDFLARE_ACCOUNT_ID}/workers/scripts/${CONSUMER_WORKER}/subdomain" \
    "${AUTH[@]}" --data "{\"enabled\":${enabled},\"previews_enabled\":false}"
}

close_ingress() {
  set +e
  set_subdomain false >/dev/null 2>&1
  public=0
  set -e
}

cat > /tmp/piner-version-retry.toml <<'EOF'
name = "pino-web-piner-staging"
compatibility_date = "2026-08-10"
workers_dev = false
preview_urls = false
EOF

rollback() {
  close_ingress
  if [ "$changed" -eq 1 ]; then
    set +e
    npx --yes wrangler@4.122.0 versions deploy "${EXPECTED_PREVIOUS_CONSUMER_VERSION}@100%" --config /tmp/piner-version-retry.toml -y >/dev/null 2>&1
    rc=$?
    set -e
    if [ "$rc" -eq 0 ] && [ "$(active_version "$CONSUMER_WORKER" || true)" = "$EXPECTED_PREVIOUS_CONSUMER_VERSION" ]; then
      echo "ROLLBACK=PASS"
      changed=0
    else
      echo "ROLLBACK=FAILED_BUT_INGRESS_CLOSED"
    fi
  fi
}
trap rollback EXIT INT TERM

current="$(active_version "$CONSUMER_WORKER")"
[ "$current" = "$EXPECTED_PREVIOUS_CONSUMER_VERSION" ] || { echo 'VERSION_RETRY=FAIL_SAFE'; echo 'REASON=consumer active version drift'; exit 1; }
[ "$(active_version "$CORE_WORKER")" = "$EXPECTED_CORE_VERSION" ] || { echo 'VERSION_RETRY=FAIL_SAFE'; echo 'REASON=Core staging version drift'; exit 1; }
prod_before="$(active_version "$PRODUCTION_WEB_WORKER")"
[ -n "$prod_before" ] || { echo 'VERSION_RETRY=FAIL_SAFE'; echo 'REASON=production pino-web version unavailable'; exit 1; }

subdomain="$(curl -fsS "${API}/accounts/${CLOUDFLARE_ACCOUNT_ID}/workers/scripts/${CONSUMER_WORKER}/subdomain" "${AUTH[@]}")"
jq -e '.result.enabled == false and .result.previews_enabled == false' <<<"$subdomain" >/dev/null || { echo 'VERSION_RETRY=FAIL_SAFE'; echo 'REASON=consumer ingress already open'; exit 1; }

detail="$(curl -fsS "${API}/accounts/${CLOUDFLARE_ACCOUNT_ID}/workers/scripts/${CONSUMER_WORKER}/versions/${TARGET_CONSUMER_VERSION}" "${AUTH[@]}")"
jq -e '.success == true' <<<"$detail" >/dev/null
jq -e '[.result.resources.bindings[]? | select(.name=="PINO_MEMBER_CORE" and .type=="service" and .service=="pino-core-staging" and .entrypoint=="ParentMemberControlPlane")] | length == 1' <<<"$detail" >/dev/null || { echo 'VERSION_RETRY=FAIL_SAFE'; echo 'REASON=target binding metadata mismatch'; exit 1; }

echo "TARGET_BINDING=VERIFIED"
npx --yes wrangler@4.122.0 versions deploy "${TARGET_CONSUMER_VERSION}@100%" --config /tmp/piner-version-retry.toml -y >/dev/null
changed=1
[ "$(active_version "$CONSUMER_WORKER")" = "$TARGET_CONSUMER_VERSION" ] || { echo 'VERSION_RETRY=FAIL_SAFE'; echo 'REASON=target version not active'; exit 1; }

# Give the service-binding/version graph a bounded stabilization window before ingress smoke.
sleep 20

open="$(set_subdomain true)"
jq -e '.result.enabled == true and .result.previews_enabled == false' <<<"$open" >/dev/null || { echo 'VERSION_RETRY=FAIL_SAFE'; echo 'REASON=temporary ingress did not open'; exit 1; }
public=1

build_ok=0
for attempt in $(seq 1 10); do
  status="$(curl -sS -o /tmp/security-build-info.json -w '%{http_code}' "${CONSUMER_BASE}/build-info.json" || true)"
  if [ "$status" = "200" ] && [ "$(jq -r '.commit // empty' /tmp/security-build-info.json 2>/dev/null || true)" = "$PINO_WEB_SHA" ]; then
    build_ok=1
    break
  fi
  sleep 2
done
[ "$build_ok" -eq 1 ] || { echo 'VERSION_RETRY=FAIL_SAFE'; echo 'REASON=exact candidate build-info unavailable'; exit 1; }

auth_ok=0
for attempt in $(seq 1 15); do
  status="$(curl -sS -o /tmp/security-auth.json -w '%{http_code}' \
    -X POST "${CONSUMER_BASE}/api/piner/auth/login" \
    -H 'Content-Type: application/json' \
    --data '{"identifierType":"EMAIL","identifierValue":"transport-probe","pin":"123456"}' || true)"
  code="$(jq -r '.error.code // empty' /tmp/security-auth.json 2>/dev/null || true)"
  if [ "$status" = "400" ] && [ "$code" = "PLATFORM_INVALID_INPUT" ]; then
    auth_ok=1
    echo "AUTH_ATTEMPT=$attempt"
    break
  fi
  safe_body="$(tr '\n' ' ' </tmp/security-auth.json 2>/dev/null | head -c 120 || true)"
  echo "AUTH_ATTEMPT=$attempt HTTP=$status BODY=${safe_body}"
  sleep 2
done
[ "$auth_ok" -eq 1 ] || { echo 'VERSION_RETRY=FAIL_SAFE'; echo 'REASON=private binding did not stabilize'; exit 1; }

close_ingress
final_subdomain="$(curl -fsS "${API}/accounts/${CLOUDFLARE_ACCOUNT_ID}/workers/scripts/${CONSUMER_WORKER}/subdomain" "${AUTH[@]}")"
jq -e '.result.enabled == false and .result.previews_enabled == false' <<<"$final_subdomain" >/dev/null || { echo 'VERSION_RETRY=FAIL_SAFE'; echo 'REASON=final ingress not closed'; exit 1; }
[ "$(active_version "$CONSUMER_WORKER")" = "$TARGET_CONSUMER_VERSION" ] || { echo 'VERSION_RETRY=FAIL_SAFE'; echo 'REASON=target version lost after smoke'; exit 1; }
[ "$(active_version "$CORE_WORKER")" = "$EXPECTED_CORE_VERSION" ] || { echo 'VERSION_RETRY=FAIL_SAFE'; echo 'REASON=Core staging changed'; exit 1; }
[ "$(active_version "$PRODUCTION_WEB_WORKER")" = "$prod_before" ] || { echo 'VERSION_RETRY=FAIL_SAFE'; echo 'REASON=production pino-web changed'; exit 1; }

changed=0
trap - EXIT INT TERM
echo "VERSION_RETRY=PASS"
echo "PINO_WEB_SOURCE=$PINO_WEB_SHA"
echo "CONSUMER_VERSION=$TARGET_CONSUMER_VERSION"
echo "CORE_STAGING_VERSION=$EXPECTED_CORE_VERSION"
echo "FINAL_PUBLIC_INGRESS=CLOSED"
echo "D1_MUTATION=NONE"
echo "PARENT_SESSION_MUTATION=NONE"
