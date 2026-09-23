#!/usr/bin/env bash
set -euo pipefail
script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$script_dir/.."
label="${1:-forward-mutation}"
local_minute="$(TZ=Asia/Ho_Chi_Minh date +%H:%M)"
[[ "$local_minute" < "23:30" ]] || { echo "Unsafe staging forward-mutation window before ${label}" >&2; exit 1; }
bash scripts/assert-wfm-staff-checkin-cross-runtime-staging-authority.sh
echo "FORWARD_MUTATION_AUTHORITY_OK:${label}:${local_minute}"
