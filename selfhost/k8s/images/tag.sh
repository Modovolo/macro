#!/usr/bin/env bash
# Print the image tag for a commit (default HEAD): a hash of every image input.
#   = the repo tree minus .github/ and selfhost/, plus selfhost/k8s/{images,generated,render.py}
# So a commit that only touches manifests, docs or workflows reuses the images
# already pushed, and CI skips the rebuild. Uncommitted changes are not counted.
# Usage: images/tag.sh [rev]
set -euo pipefail
REPO="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
REV="${1:-HEAD}"
{
  git -C "$REPO" ls-tree "$REV" | awk -F'\t' '$2 != ".github" && $2 != "selfhost"'
  git -C "$REPO" ls-tree "$REV" selfhost/k8s/images selfhost/k8s/generated selfhost/k8s/render.py
} | git hash-object --stdin | cut -c1-12
