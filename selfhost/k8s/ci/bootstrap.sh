#!/usr/bin/env bash
# One-time cluster setup, run locally with your admin kube context:
#   - namespace `macro`
#   - Secret macro-oauth2-proxy (the Keycloak gate: client `macro` in realm
#     `workspace`; secret from MACRO_OIDC_CLIENT_SECRET, or prompted)
#   - ServiceAccount macro-deployer, scoped to the namespace (ci/deployer-rbac.yaml)
# Writes a kubeconfig for that ServiceAccount to OUT. Store it base64-encoded as
# the KUBE_CONFIG secret of the GitHub environment `selfhost`, then delete it.
# Usage: ci/bootstrap.sh OUT
set -euo pipefail
OUT="${1:?usage: ci/bootstrap.sh path/to/macro-deployer.kubeconfig}"
cd "$(dirname "$0")/.."
NS=macro

kubectl apply -f base/namespace.yaml

if ! kubectl -n $NS get secret macro-oauth2-proxy >/dev/null 2>&1; then
  client_secret="${MACRO_OIDC_CLIENT_SECRET:-}"
  if [ -z "$client_secret" ]; then
    read -rsp "Keycloak client 'macro' secret: " client_secret; echo >&2
  fi
  [ -n "$client_secret" ] || { echo "no client secret given" >&2; exit 1; }
  kubectl -n $NS create secret generic macro-oauth2-proxy \
    --from-literal=OAUTH2_PROXY_CLIENT_SECRET="$client_secret" \
    --from-literal=OAUTH2_PROXY_COOKIE_SECRET="$(head -c 32 /dev/urandom | base64 | tr -d '\n' | tr '+/' '-_' | cut -c1-32)"
fi

kubectl apply -f ci/deployer-rbac.yaml
kubectl apply -f ../discord_export/bootstrap.yaml

token=""
for _ in $(seq 30); do
  token=$(kubectl -n $NS get secret macro-deployer-token -o jsonpath='{.data.token}' 2>/dev/null | base64 -d || true)
  [ -n "$token" ] && break
  sleep 1
done
[ -n "$token" ] || { echo "token for macro-deployer was never issued" >&2; exit 1; }

server=$(kubectl config view --minify --raw -o jsonpath='{.clusters[0].cluster.server}')
ca=$(kubectl config view --minify --raw -o jsonpath='{.clusters[0].cluster.certificate-authority-data}')
umask 077
cat > "$OUT" <<EOF
apiVersion: v1
kind: Config
clusters: [{name: macro, cluster: {server: "$server", certificate-authority-data: "$ca"}}]
users: [{name: macro-deployer, user: {token: "$token"}}]
contexts: [{name: macro-deployer, context: {cluster: macro, user: macro-deployer, namespace: $NS}}]
current-context: macro-deployer
EOF
echo "wrote $OUT. Check it: KUBECONFIG=$OUT kubectl -n $NS get pods"
echo "then: base64 -w0 $OUT  -> GitHub environment 'selfhost' secret KUBE_CONFIG; delete $OUT"
