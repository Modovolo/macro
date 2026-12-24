#!/usr/bin/env bash
# Reuse a source-free toolchain tag across runner VMs. Run after registry login.
set -euo pipefail
name=${1:?image}
case "$name" in proxy|services) ;; *) exit 2 ;; esac
here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -f "$tmp/Dockerfile"; rmdir "$tmp"' EXIT
# The same stage is built inline by local builds. Never send repository inputs.
sed '/^# End toolchain$/,$d' "$here/$name.Dockerfile" > "$tmp/Dockerfile"
grep -q '^# End toolchain$' "$here/$name.Dockerfile"
key=$(sha256sum "$tmp/Dockerfile" | cut -c1-20)
repo="${REG:-docker.io/jmarji}/macro-$name"
ref="$repo:tools-$key"
if ! docker manifest inspect "$ref" >/dev/null 2>&1; then
  docker buildx build --platform linux/amd64 --target tools --provenance=false --push -t "$ref" "$tmp"
fi
digest=$(docker buildx imagetools inspect "$ref" | awk '$1=="Digest:" && !digest {digest=$2} END {print digest}')
[[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]]
echo "toolchain=$repo@$digest" >> "$GITHUB_OUTPUT"
echo "key=$name-$key" >> "$GITHUB_OUTPUT"
