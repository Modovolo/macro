#!/usr/bin/env bash
# Render + apply Macro to the current kube context, then wait for it to settle.
# The images for TAG must already be pushed (images/build.sh, or CI).
# One-time cluster setup first: ci/bootstrap.sh.
# Env: TAG (default images/tag.sh), REG (default docker.io/jmarji),
#      WAIT=0 to return right after applying.
# Usage: ./deploy.sh
set -euo pipefail
cd "$(dirname "$0")"
NS=macro
TAG="${TAG:-$(images/tag.sh)}"
REG="${REG:-docker.io/jmarji}"
WAIT="${WAIT:-1}"
IMAGES=(services proxy init sync websocket lexical ai-editing opensearch)

if command -v docker >/dev/null; then
  for i in "${IMAGES[@]}"; do
    docker manifest inspect "$REG/macro-$i:$TAG" >/dev/null 2>&1 \
      || { echo "missing image $REG/macro-$i:$TAG (build it first)" >&2; exit 1; }
  done
fi
kubectl -n $NS get secret macro-oauth2-proxy >/dev/null 2>&1 \
  || { echo "secret $NS/macro-oauth2-proxy missing: run ci/bootstrap.sh once" >&2; exit 1; }
kubectl -n $NS get secret macro-oidc >/dev/null 2>&1 \
  || { echo "secret $NS/macro-oidc missing: see the header of base/gateway.yaml" >&2; exit 1; }

kubectl -n $NS get secret macro-private >/dev/null 2>&1 \
  || { echo "secret $NS/macro-private missing: run ci/make_secrets.py once" >&2; exit 1; }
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

# A throwaway overlay pinning every Macro image to $TAG.
mkdir -p overlays/.deploy
{
  printf 'apiVersion: kustomize.config.k8s.io/v1beta1\nkind: Kustomization\nresources: [../lke]\nimages:\n'
  for i in "${IMAGES[@]}"; do
    printf '  - {name: macro-%s, newName: %s/macro-%s, newTag: "%s"}\n' "$i" "$REG" "$i" "$TAG"
  done
} > overlays/.deploy/kustomization.yaml

echo "deploying tag $TAG"
# Jobs are immutable, and macro-init must re-run on every upgrade (migrations).
kubectl -n $NS delete job macro-init --ignore-not-found --wait=true
kubectl kustomize --load-restrictor LoadRestrictionsNone overlays/.deploy | kubectl apply -f -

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
for r in $(kubectl -n $NS get deploy,statefulset -o name); do
  kubectl -n $NS rollout status "$r" --timeout="${ROLLOUT_TIMEOUT:-15m}"
done
echo "deployed $TAG"
