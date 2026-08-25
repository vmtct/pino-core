#!/usr/bin/env bash
set -euo pipefail

: "${CLOUDFLARE_API_TOKEN:?CLOUDFLARE_API_TOKEN is required}"
: "${CLOUDFLARE_ACCOUNT_ID:?CLOUDFLARE_ACCOUNT_ID is required}"
: "${PINO_WEB_SHA:?PINO_WEB_SHA is required}"
: "${EXPECTED_CORE_VERSION:?EXPECTED_CORE_VERSION is required}"

CF_ACCOUNT_ID="$CLOUDFLARE_ACCOUNT_ID"
CORE_WORKER="pino-core-staging"
CONSUMER_WORKER="pino-web-piner-staging"
PRODUCTION_WEB_WORKER="pino-web"
ACCOUNT_SUBDOMAIN="minhtri-van42"
API="https://api.cloudflare.com/client/v4"
AUTH=(-H "Authorization: Bearer ${CLOUDFLARE_API_TOKEN}" -H "Content-Type: application/json")
CONSUMER_BASE="https://${CONSUMER_WORKER}.${ACCOUNT_SUBDOMAIN}.workers.dev"

fail() {
  echo "PINER_STAGING_CONSUMER_SMOKE=FAIL_SAFE"
  echo "REASON=$1"
  exit 1
}

active_version() {
  local worker="$1"
  local payload
  payload="$(curl -fsS "${API}/accounts/${CF_ACCOUNT_ID}/workers/scripts/${worker}/deployments" "${AUTH[@]}")" || return 1
  jq -r '.result.deployments[0].versions[]? | select(.percentage == 100) | .version_id // empty' <<<"$payload" | head -1
}

subdomain_state() {
  local worker="$1"
  curl -fsS "${API}/accounts/${CF_ACCOUNT_ID}/workers/scripts/${worker}/subdomain" "${AUTH[@]}"
}

set_subdomain() {
  local worker="$1"
  local enabled="$2"
  curl -fsS -X POST "${API}/accounts/${CF_ACCOUNT_ID}/workers/scripts/${worker}/subdomain" \
    "${AUTH[@]}" \
    --data "{\"enabled\":${enabled},\"previews_enabled\":false}"
}

public_enabled=0
close_public() {
  if [ "$public_enabled" -eq 1 ]; then
    set +e
    close_payload="$(set_subdomain "$CONSUMER_WORKER" false 2>/dev/null)"
    close_rc=$?
    if [ "$close_rc" -eq 0 ] && jq -e '.success == true and .result.enabled == false and .result.previews_enabled == false' <<<"$close_payload" >/dev/null 2>&1; then
      echo "EMERGENCY_PUBLIC_CLOSE=PASS"
      public_enabled=0
    else
      echo "EMERGENCY_PUBLIC_CLOSE=FAILED"
    fi
    set -e
  fi
}
trap close_public EXIT INT TERM

cd "${GITHUB_WORKSPACE}/pino-web"
test "$(git rev-parse HEAD)" = "$PINO_WEB_SHA" || fail "pino-web checkout does not match exact candidate"
test -z "$(git status --porcelain)" || fail "pino-web candidate is dirty before build"
grep -q 'url.pathname.startsWith("/api/piner/")' worker-entry.ts || fail "Piner namespace missing"
grep -q 'PINO_MEMBER_CORE' lib/piner-member-core-adapter.ts || fail "private member binding adapter missing"
grep -q '__Host-piner_session' lib/piner-member-core-adapter.ts || fail "HttpOnly session adapter missing"

core_before="$(active_version "$CORE_WORKER")" || fail "cannot read Core staging deployment"
[ "$core_before" = "$EXPECTED_CORE_VERSION" ] || fail "Core staging active version drifted"
core_detail="$(curl -fsS "${API}/accounts/${CF_ACCOUNT_ID}/workers/scripts/${CORE_WORKER}/versions/${core_before}" "${AUTH[@]}")" || fail "cannot inspect Core staging version"
jq -e '[.result.resources.script.named_handlers[]?.name, (.result.resources.script_runtime.exports // {} | to_entries[]? | select(.value.type == "worker") | .key)] | index("ParentMemberControlPlane") != null' <<<"$core_detail" >/dev/null || fail "Core staging lacks ParentMemberControlPlane"
core_subdomain="$(subdomain_state "$CORE_WORKER")" || fail "cannot read Core staging subdomain state"
jq -e '.success == true and .result.enabled == false and .result.previews_enabled == false' <<<"$core_subdomain" >/dev/null || fail "Core staging public ingress is open"

prod_web_before="$(active_version "$PRODUCTION_WEB_WORKER")" || fail "cannot snapshot production pino-web deployment"
[ -n "$prod_web_before" ] || fail "cannot resolve production pino-web active version"

domains="$(curl -fsS "${API}/accounts/${CF_ACCOUNT_ID}/workers/domains" "${AUTH[@]}")" || fail "cannot read Worker custom domains"
jq -e --arg s "$CONSUMER_WORKER" '[.result[]? | select(.service==$s)] | length == 0' <<<"$domains" >/dev/null || fail "staging consumer already has a custom domain"

cat > wrangler.piner-staging.generated.toml <<'EOF'
name = "pino-web-piner-staging"
main = "worker-entry.ts"
compatibility_date = "2026-08-10"
keep_vars = false
workers_dev = false
preview_urls = false

[vars]
ENVIRONMENT = "staging"

[[services]]
binding = "PINO_MEMBER_CORE"
service = "pino-core-staging"
entrypoint = "ParentMemberControlPlane"

[assets]
directory = "./out"
binding = "ASSETS"
run_worker_first = ["/api/*"]
EOF

export WORKERS_CI_COMMIT_SHA="$PINO_WEB_SHA"
npm install --package-lock=false --no-audit --no-fund
node --test --experimental-strip-types test/piner-member-core-adapter.test.ts
npm run typecheck
npm run build

test -f out/piner/index.html || fail "Piner static export missing"
grep -q "$PINO_WEB_SHA" worker-build-info.ts || fail "build provenance does not contain exact pino-web SHA"

npx --yes wrangler@4.122.0 deploy --config wrangler.piner-staging.generated.toml >/tmp/piner-staging-deploy.log || fail "staging consumer deploy failed"

settings="$(curl -fsS "${API}/accounts/${CF_ACCOUNT_ID}/workers/scripts/${CONSUMER_WORKER}/settings" "${AUTH[@]}")" || fail "cannot read staging consumer settings"
jq -e '[.result.bindings[]?.name] | index("PINO_MEMBER_CORE") != null' <<<"$settings" >/dev/null || fail "PINO_MEMBER_CORE binding missing after deploy"
consumer_closed="$(subdomain_state "$CONSUMER_WORKER")" || fail "cannot read staging consumer subdomain state"
jq -e '.success == true and .result.enabled == false and .result.previews_enabled == false' <<<"$consumer_closed" >/dev/null || fail "staging consumer was not deployed closed"

# Prove we have authority to close the temporary smoke ingress before opening it.
closure_preflight="$(set_subdomain "$CONSUMER_WORKER" false)" || fail "cannot exercise staging consumer closure control"
jq -e '.success == true and .result.enabled == false and .result.previews_enabled == false' <<<"$closure_preflight" >/dev/null || fail "closure control did not confirm closed state"

open_payload="$(set_subdomain "$CONSUMER_WORKER" true)" || fail "cannot enable temporary staging smoke ingress"
jq -e '.success == true and .result.enabled == true and .result.previews_enabled == false' <<<"$open_payload" >/dev/null || fail "temporary staging smoke ingress did not enable"
public_enabled=1

build_ok=0
for attempt in $(seq 1 15); do
  status="$(curl -sS -o /tmp/piner-build-info.json -w '%{http_code}' "${CONSUMER_BASE}/build-info.json" || true)"
  if [ "$status" = "200" ]; then
    deployed_sha="$(jq -r '.commit // empty' /tmp/piner-build-info.json 2>/dev/null || true)"
    if [ "$deployed_sha" = "$PINO_WEB_SHA" ]; then
      build_ok=1
      break
    fi
  fi
  sleep 2
done
[ "$build_ok" -eq 1 ] || fail "temporary ingress did not serve exact pino-web candidate"

# Deliberately invalid identifierType: Core rejects before Parent lookup/PIN verification,
# so this proves BFF -> private Core transport without credential/session/D1 mutation.
smoke_status="$(curl -sS -o /tmp/piner-auth-smoke.json -w '%{http_code}' \
  -X POST "${CONSUMER_BASE}/api/piner/auth/login" \
  -H 'Content-Type: application/json' \
  --data '{"identifierType":"EMAIL","identifierValue":"transport-probe","pin":"123456"}')"
echo "PINER_AUTH_SMOKE_HTTP=$smoke_status"
cat /tmp/piner-auth-smoke.json
[ "$smoke_status" = "400" ] || fail "private Parent PIN transport did not return bounded Core validation response"
smoke_code="$(jq -r '.error.code // empty' /tmp/piner-auth-smoke.json 2>/dev/null || true)"
[ "$smoke_code" = "PLATFORM_INVALID_INPUT" ] || fail "response did not originate from canonical Core validation contract"

close_payload="$(set_subdomain "$CONSUMER_WORKER" false)" || fail "cannot close temporary staging smoke ingress"
jq -e '.success == true and .result.enabled == false and .result.previews_enabled == false' <<<"$close_payload" >/dev/null || fail "temporary staging smoke ingress remained enabled"
public_enabled=0

final_subdomain="$(subdomain_state "$CONSUMER_WORKER")" || fail "cannot verify final consumer perimeter"
jq -e '.success == true and .result.enabled == false and .result.previews_enabled == false' <<<"$final_subdomain" >/dev/null || fail "final staging consumer perimeter is open"
final_domains="$(curl -fsS "${API}/accounts/${CF_ACCOUNT_ID}/workers/domains" "${AUTH[@]}")" || fail "cannot verify final domains"
jq -e --arg s "$CONSUMER_WORKER" '[.result[]? | select(.service==$s)] | length == 0' <<<"$final_domains" >/dev/null || fail "staging consumer gained a custom domain"

core_after="$(active_version "$CORE_WORKER")" || fail "cannot verify Core staging version after smoke"
[ "$core_after" = "$core_before" ] || fail "Core staging traffic changed during consumer smoke"
prod_web_after="$(active_version "$PRODUCTION_WEB_WORKER")" || fail "cannot verify production pino-web version after smoke"
[ "$prod_web_after" = "$prod_web_before" ] || fail "production pino-web traffic changed during staging consumer smoke"

consumer_version="$(active_version "$CONSUMER_WORKER")" || fail "cannot resolve staging consumer active version"
[ -n "$consumer_version" ] || fail "staging consumer has no active version"

trap - EXIT INT TERM
echo "PINER_STAGING_CONSUMER_SMOKE=PASS"
echo "PINO_WEB_SOURCE=$PINO_WEB_SHA"
echo "CONSUMER_WORKER=$CONSUMER_WORKER"
echo "CONSUMER_VERSION=$consumer_version"
echo "CORE_STAGING_VERSION=$core_after"
echo "PRIVATE_BINDING=PINO_MEMBER_CORE->pino-core-staging:ParentMemberControlPlane"
echo "AUTH_TRANSPORT=PROVEN_BY_PLATFORM_INVALID_INPUT"
echo "FINAL_PUBLIC_INGRESS=CLOSED"
echo "CUSTOM_DOMAIN=NONE"
echo "PRODUCTION_WEB_VERSION_UNCHANGED=$prod_web_after"
echo "D1_MUTATION=NONE"
echo "PARENT_SESSION_MUTATION=NONE"
