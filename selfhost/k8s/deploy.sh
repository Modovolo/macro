#!/usr/bin/env bash
# Render + apply Macro to the current kube context, then wait for it to settle.
# The images for the resolved map must already be pushed (images/build.sh, or CI).
# One-time cluster setup first: ci/bootstrap.sh.
# Env: IMAGE_TAGS (default git plan) or TAG (legacy override), REG (default docker.io/jmarji),
#      WAIT=0 to return right after applying.
# Usage: ./deploy.sh
set -euo pipefail
cd "$(dirname "$0")"
NS=macro
export REG="${REG:-docker.io/jmarji}"
WAIT="${WAIT:-1}"
map=$(python3 images/plan.py --format lines)
# Fail closed before making any cluster changes, including partial builds.
python3 images/plan.py --format verify
kubectl -n $NS get secret macro-oidc >/dev/null 2>&1 \
  || { echo "secret $NS/macro-oidc missing: run ci/bootstrap.sh once" >&2; exit 1; }

python3 render.py --check-private
kubectl -n $NS get secret macro-storage >/dev/null 2>&1 \
  || { echo "secret $NS/macro-storage missing: run ci/setup_storage.py once" >&2; exit 1; }

# Bootstrap this isolated namespace once with an admin identity, not the CI token.
if [ "$(kubectl auth can-i create deployments -n macro-discord-export)" != yes ]; then
  echo "Discord exports need one-time admin setup: kubectl apply -f selfhost/discord_export/bootstrap.yaml" >&2
  exit 1
fi
kubectl kustomize --load-restrictor LoadRestrictionsNone ../discord_export | kubectl apply -f -
kubectl rollout restart -n macro-discord-export deployment/discord-export
if [ "$WAIT" != 0 ]; then
  kubectl rollout status -n macro-discord-export deployment/discord-export --timeout=180s
fi

python3 render.py
python3 gen_services.py

# A throwaway overlay pinning each Macro image to its own tag.
mkdir -p overlays/.deploy
{
  printf 'apiVersion: kustomize.config.k8s.io/v1beta1\nkind: Kustomization\nresources: [../lke]\nimages:\n'
  while read -r i tag; do
    printf '  - {name: macro-%s, newName: %s/macro-%s, newTag: "%s"}\n' "$i" "$REG" "$i" "$tag"
  done <<< "$map"
} > overlays/.deploy/kustomization.yaml

echo "Deploying images"
echo "$map"
# Catch missing overlay inputs before removing the existing initialization job.
rendered=$(mktemp)
trap 'rm -f "$rendered"' EXIT
kubectl kustomize --load-restrictor LoadRestrictionsNone overlays/.deploy > "$rendered"
test -s "$rendered"
# Jobs are immutable, and macro-init must re-run on every upgrade (migrations).
kubectl -n $NS delete job macro-init --ignore-not-found --wait=true
kubectl apply -f "$rendered"

# A StatefulSet never replaces a pod that isn't Ready, so one that crash-loops on
# an old revision would block its own fix. Delete those; they come back updated.
for s in $(kubectl -n $NS get statefulset -o jsonpath='{.items[*].metadata.name}'); do
  gen=$(kubectl -n $NS get statefulset "$s" -o jsonpath='{.metadata.generation}')
  kubectl -n $NS wait "statefulset/$s" --for=jsonpath='{.status.observedGeneration}'="$gen" --timeout=2m >/dev/null
  want=$(kubectl -n $NS get statefulset "$s" -o jsonpath='{.status.updateRevision}')
  kubectl -n $NS get pods -l "app=$s,controller-revision-hash!=$want" \
    -o jsonpath='{range .items[*]}{.metadata.name} {.status.conditions[?(@.type=="Ready")].status}{"\n"}{end}' |
    while read -r pod ready; do
      [ "$ready" = True ] || kubectl -n $NS delete pod "$pod" --wait=false
    done
done

[ "$WAIT" = 1 ] || { echo "watch: kubectl -n $NS get pods -w"; exit 0; }

on_fail() {
  echo "::group::pods" ; kubectl -n $NS get pods -o wide || true; echo "::endgroup::"
  echo "::group::recent events"
  kubectl -n $NS get events --sort-by=.lastTimestamp | tail -40 || true
  echo "::endgroup::"
}
trap 'on_fail' ERR
kubectl -n $NS wait --for=condition=complete job/macro-init --timeout="${JOB_TIMEOUT:-30m}"

# Services that exited while macro-init was still preparing their dependencies are
# now backing off, possibly past their progress deadline. Start those afresh.
for d in $(kubectl -n $NS get deploy -o jsonpath='{range .items[?(@.status.unavailableReplicas)]}{.metadata.name}{"\n"}{end}'); do
  kubectl -n $NS rollout restart "deploy/$d"
done
# Check independent rollouts concurrently and propagate every failure.
kubectl -n "$NS" get deploy,statefulset -o name |
  xargs -r -n 1 -P 6 kubectl -n "$NS" rollout status --timeout="${ROLLOUT_TIMEOUT:-15m}"
echo "Deployment complete"
