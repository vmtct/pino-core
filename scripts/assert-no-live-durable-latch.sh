#!/usr/bin/env bash
set -euo pipefail
repo="${1:-vmtct/pino-core}"
marker_path=".github/pino/live-durable-latch.json"
pages="$(gh api --paginate --slurp "/repos/${repo}/commits?sha=main&path=${marker_path}&per_page=100")"
count="$(jq '[.[]?[]?] | length' <<<"$pages")"
[ "$count" -eq 0 ] || { echo "LIVE_DURABLE latch exists in reachable main history; PRE_GA mutation authority is permanently revoked." >&2; exit 1; }
