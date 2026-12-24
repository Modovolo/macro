#!/usr/bin/env bash
# Print all image tags as JSON or one tag: images/tag.sh [rev] [image]
set -euo pipefail
unset TAG IMAGE_TAGS
args=(--rev "${1:-HEAD}")
if [[ $# -gt 1 ]]; then args+=(--image "$2"); fi
exec python3 "$(dirname "$0")/plan.py" "${args[@]}"
