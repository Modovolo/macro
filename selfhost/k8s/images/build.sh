#!/usr/bin/env bash
# Build + push Macro images. Usage: images/build.sh [image...]
#   images: services proxy init sync websocket lexical ai-editing opensearch
# Env: IMAGE_TAGS (default git plan) or TAG (one legacy tag), REG (default docker.io/jmarji),
#      PUSH=0 to load locally instead of pushing,
#      SKIP_EXISTING=1 to skip images whose tag is already in the registry.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
K8S="$(cd "$HERE/.." && pwd)"
REPO="$(git -C "$HERE" rev-parse --show-toplevel)"
map=$(python3 "$HERE/plan.py" --format lines)
declare -A tags
while read -r name tag; do tags[$name]=$tag; done <<< "$map"
manifests=$(mktemp -d)
trap 'rm -rf -- "$manifests"' EXIT
REG="${REG:-docker.io/jmarji}"
PUSH="${PUSH:-1}"
SKIP_EXISTING="${SKIP_EXISTING:-0}"
REV="$(git -C "$REPO" rev-parse HEAD)"
ALL=(services proxy init sync websocket lexical ai-editing opensearch)
sel=("$@"); [ ${#sel[@]} -eq 0 ] && sel=("${ALL[@]}")

build() { # name dockerfile context [extra args...]
  local name=$1 df=$2 ctx=$3; shift 3
  local ref="$REG/macro-$name:${tags[$name]}"
  if [ "$SKIP_EXISTING" = 1 ] && docker manifest inspect "$ref" >/dev/null 2>&1; then
    echo "==> $ref already pushed, skipping"
    return
  fi
  local out=--load
  if [ "$PUSH" = 1 ]; then
    # Fast gzip keeps standard image layers while reducing export CPU time.
    out=--output=type=image,push=true,compression=gzip,compression-level=1
  fi
  if [[ "$name" == services || "$name" == proxy ]]; then
    python3 "$HERE/dependencies.py" "$manifests"
    set -- "$@" --build-context "manifests=$manifests"
    if [[ -n "${TOOLCHAIN:-}" ]]; then
      set -- "$@" --build-arg "TOOLCHAIN=$TOOLCHAIN"
    fi
  fi
  echo "==> $ref"
  docker buildx build --platform linux/amd64 --provenance=false -f "$df" \
    --build-context k8s="$K8S" \
    --label org.opencontainers.image.revision="$REV" \
    --label org.opencontainers.image.source=https://github.com/Modovolo/macro \
    -t "$ref" "$@" "$out" "$ctx"
}

for s in "${sel[@]}"; do case $s in
  services)   build services   "$HERE/services.Dockerfile"   "$REPO" ;;
  proxy)      (cd "$K8S" && python3 render.py >/dev/null); build proxy "$HERE/proxy.Dockerfile" "$REPO" ;;
  init)       build init       "$HERE/init.Dockerfile"       "$REPO" ;;
  ai-editing) build ai-editing "$HERE/ai-editing.Dockerfile" "$REPO" ;;
  sync)       build sync       "$REPO/docker/sync-service.Dockerfile"      "$REPO" ;;
  websocket)  build websocket  "$REPO/docker/websocket-service.Dockerfile" "$REPO" ;;
  lexical)    build lexical    "$REPO/docker/lexical-service.Dockerfile"   "$REPO" --build-arg GITHUB_PACKAGES_TOKEN= ;;
  opensearch) build opensearch "$REPO/infra/local/opensearch/Dockerfile"   "$REPO/infra/local/opensearch" ;;
  *) echo "unknown image $s" >&2; exit 1 ;;
esac; done
