#!/usr/bin/env bash
set -euo pipefail
repo="${1:-vmtct/pino-core}"
bash scripts/assert-no-live-durable-latch.sh "$repo"
decision="$(gh api "/repos/${repo}/issues/600")"
jq -e '.state=="open" and .user.login=="vmtct" and .title=="P0 PINO Production: govern PRE_GA_RESETTABLE production reset release" and (.body|contains("Production is explicitly **PRE_GA_RESETTABLE**")) and (.body|contains("Current production data is disposable/mock."))' <<<"$decision" >/dev/null
comments="$(gh api --paginate "/repos/${repo}/issues/600/comments?per_page=100" --jq '.[]' | jq -s '.')"
jq -e '[.[] | select(.user.login=="vmtct" and ((.body // "") | contains("Production is explicitly **LIVE_DURABLE**")))] | length==0' <<<"$comments" >/dev/null
