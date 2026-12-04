#!/usr/bin/env bash
set -euo pipefail
worker="${1:?worker}"; old_deployment="${2:?old deployment}"; old_version="${3:?old version}"; candidate_version="${4:?candidate version}"; marker="${5:?marker}"; mode="${6:?mode}"
account="${CF_ACCOUNT_ID:?CF_ACCOUNT_ID}"; token="${CF_API_TOKEN:?CF_API_TOKEN}"
api="https://api.cloudflare.com/client/v4"; auth=(-H "Authorization: Bearer ${token}" -H 'Content-Type: application/json')
# A legacy Core watchdog must never restore a cross-D1 greenfield release.
# Check mode before even treating an observed deployment as a no-op.
if [ "$mode" = core ]; then
  [ "$worker" = pino-core ] && [[ "$marker" =~ ^PINO_CORE_PRODUCTION_RELEASE:[0-9a-f]{40}:[1-9][0-9]*:[1-9][0-9]*:[0-9a-f-]{36}$ ]] || { echo REFUSE_CROSS_MODE; exit 2; }
fi
state="$(curl -fsS "${api}/accounts/${account}/workers/scripts/${worker}/deployments" "${auth[@]}")"
current_deployment="$(jq -r '.result.deployments[0].id // empty' <<<"$state")"
current_version="$(jq -r '.result.deployments[0].versions[]? | select(.percentage==100) | .version_id // empty' <<<"$state" | head -1)"
current_marker="$(jq -r '.result.deployments[0].annotations["workers/message"] // empty' <<<"$state")"
previous_deployment="$(jq -r '.result.deployments[1].id // empty' <<<"$state")"
[ -n "$current_deployment" ] && [ -n "$current_version" ] || { echo REFUSE_UNRESOLVED; exit 2; }
if [ "$mode" = core ]; then
  jq -e '.success==true and (.errors|type=="array" and length==0) and (.result.deployments[0].versions|type=="array" and length==1 and .[0].percentage==100)' <<<"$state" >/dev/null || { echo REFUSE_TRAFFIC_SHAPE; exit 2; }
fi
if [ "$current_deployment" = "$old_deployment" ] && [ "$current_version" = "$old_version" ]; then
  if [ "$mode" = core ]; then
    [[ "$old_version" =~ ^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$ ]] || { echo REFUSE_LEGACY_DB_BINDING; exit 2; }
    detail="$(curl -fsS "${api}/accounts/${account}/workers/scripts/${worker}/versions/${old_version}" "${auth[@]}")" || { echo REFUSE_LEGACY_DB_BINDING; exit 2; }
    printf '%s' "$detail" | node scripts/production-authority/legacy-core-recovery-binding-review.mjs "$marker" "$old_version" >/dev/null || { echo REFUSE_LEGACY_DB_BINDING; exit 2; }
  fi
  echo NOOP_BASELINE; exit 0
fi
[ "$current_version" = "$candidate_version" ] && [ "$current_marker" = "$marker" ] && [ "$previous_deployment" = "$old_deployment" ] || { echo REFUSE_OWNERSHIP; exit 2; }
if [ "$mode" = core ]; then
  # Old and candidate version metadata must independently attest the canonical legacy DB.
  for version in "$old_version" "$candidate_version"; do
    [[ "$version" =~ ^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$ ]] || { echo REFUSE_LEGACY_DB_BINDING; exit 2; }
    detail="$(curl -fsS "${api}/accounts/${account}/workers/scripts/${worker}/versions/${version}" "${auth[@]}")" || { echo REFUSE_LEGACY_DB_BINDING; exit 2; }
    printf '%s' "$detail" | node scripts/production-authority/legacy-core-recovery-binding-review.mjs "$marker" "$version" >/dev/null || { echo REFUSE_LEGACY_DB_BINDING; exit 2; }
  done
  latest="$(curl -fsS "${api}/accounts/${account}/workers/scripts/${worker}/deployments" "${auth[@]}")" || { echo REFUSE_LATE_OWNERSHIP; exit 2; }
  jq -e --arg deployment "$current_deployment" --arg candidate "$candidate_version" --arg marker "$marker" --arg previous "$old_deployment" '.success==true and (.errors|type=="array" and length==0) and .result.deployments[0].id==$deployment and .result.deployments[0].annotations["workers/message"]==$marker and (.result.deployments[0].versions|type=="array" and length==1 and .[0].version_id==$candidate and .[0].percentage==100) and .result.deployments[1].id==$previous' <<<"$latest" >/dev/null || { echo REFUSE_LATE_OWNERSHIP; exit 2; }
fi
case "$mode" in
  core) CLOUDFLARE_API_TOKEN="$token" CLOUDFLARE_ACCOUNT_ID="$account" npx --yes wrangler@4.122.0 versions deploy "${old_version}@100%" --env production -y >/dev/null ;;
  team) CLOUDFLARE_API_TOKEN="$token" CLOUDFLARE_ACCOUNT_ID="$account" npx --yes wrangler@4.126.0 versions deploy "${old_version}@100%" -y >/dev/null ;;
  web) CLOUDFLARE_API_TOKEN="$token" CLOUDFLARE_ACCOUNT_ID="$account" npx wrangler versions deploy "${old_version}@100%" --name "$worker" -y >/dev/null ;;
  *) echo REFUSE_MODE; exit 2 ;;
esac
after="$(curl -fsS "${api}/accounts/${account}/workers/scripts/${worker}/deployments" "${auth[@]}")"
[ "$(jq -r '.result.deployments[0].versions[]? | select(.percentage==100) | .version_id // empty' <<<"$after" | head -1)" = "$old_version" ] || { echo REFUSE_POSTFLIGHT; exit 2; }
if [ "$mode" = core ]; then
  jq -e --arg old "$old_version" --arg prior "$current_deployment" '.success==true and (.errors|type=="array" and length==0) and (.result.deployments[0].id|type=="string" and length>0) and .result.deployments[0].id!=$prior and (.result.deployments[0].versions|type=="array" and length==1 and .[0].version_id==$old and .[0].percentage==100)' <<<"$after" >/dev/null || { echo REFUSE_POSTFLIGHT; exit 2; }
fi
echo RESTORED
