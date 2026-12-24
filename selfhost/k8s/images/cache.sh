#!/usr/bin/env bash
# Move only reusable compiler outputs between the runner cache and BuildKit.
# These mutable mounts are distinct from Docker's immutable layer cache.
set -euo pipefail
mode=${1:?restore or save}
image=${2:?proxy or services}
dir=${3:?cache directory}
case "$image" in proxy|services) ;; *) exit 2 ;; esac
mkdir -p "$dir"
args=(--build-arg "NONCE=$(date +%s%N)" --build-arg "CACHE_ID=macro-$image-v1" -f -)
case "$mode" in
  restore)
    [[ -n "$(ls -A "$dir")" ]] || exit 0
    docker buildx build "${args[@]}" "$dir" <<'DOCKER'
FROM alpine:3.22 AS restore
ARG CACHE_ID
ARG NONCE
RUN --mount=type=bind,target=/seed --mount=type=cache,id=${CACHE_ID},target=/cache,sharing=locked \
    cp -a /seed/. /cache/ && touch /ok
FROM scratch
COPY --from=restore /ok /ok
DOCKER
    ;;
  save)
    # Export into a new directory so deleted/evicted entries stay deleted.
    next=$(mktemp -d "${dir}.next.XXXXXX")
    docker buildx build "${args[@]}" --output "type=local,dest=$next" "$next" <<'DOCKER'
FROM alpine:3.22 AS export_cache
ARG CACHE_ID
ARG NONCE
RUN --mount=type=cache,id=${CACHE_ID},target=/cache,sharing=locked \
    mkdir /output && cp -a /cache/. /output/
FROM scratch
COPY --from=export_cache /output/ /
DOCKER
    test -n "$(ls -A "$next")"
    mv "$dir" "$next.previous"
    mv "$next" "$dir"
    ;;
  *) exit 2 ;;
esac
