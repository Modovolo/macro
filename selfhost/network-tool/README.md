# Selfhost network inventory

This is the central SQLite status service, not the LAN discovery application.
Run `collector.py` on the trusted LAN near the existing topology API. It polls
`GET /api/topology` and sends normalized snapshots outbound; no inbound access
to the LAN or scanning from Kubernetes is needed. Inventory includes IP/MAC
addresses and device labels: treat the database, responses and backups as private.

## Build and provision (operator only)

The manual **selfhost: build network tool** workflow runs only on the fork's
`selfhost` branch. It tests, builds and publishes `docker.io/jmarji/macro-network-tool:<commit SHA>`
(or the existing `DOCKERHUB_NAMESPACE` variable), using the existing
`DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN` repository secrets. It has no cluster
credentials or deployment step. Use the image digest in its run summary, not a
mutable tag. For a private registry repository, provision a namespace-local
pull secret and add `imagePullSecrets` to the pod in your private overlay.

The base is independent of Macro's deploy workflow. It targets namespace
`network-tool`, with restricted Pod Security, no service account token,
non-root UID/GID 10001, read-only root filesystem, and one replica with
Recreate strategy (SQLite WAL on a single RWO volume; do not scale replicas).
The LKE context observed during preparation was `lke507232-ctx`, with Calico,
amd64 nodes and `linode-block-storage-retain` (Retain). Check these again before
applying. The claim is 10 GiB; monitor capacity and take protected, consistent
SQLite backups (SQLite backup API or offline copy including WAL). Retain is not
backup; do not delete the namespace/claim casually. Review resource limits for
actual inventory size. The server needs no outbound traffic, including DNS.
Only pods labeled `app=agent-harness-service` in namespace `macro` can reach
TCP 8080; node/kubelet traffic is subject to Kubernetes' normal policy exceptions.
Namespace and pod label assignment must remain trusted.

All commands below are for a future authorized operator, not CI. From this
folder, verify context, then create only the namespace first:

```sh
kubectl config current-context
kubectl apply -f k8s/namespace.yaml
```

Create `network-tool-auth` in that namespace using your private secret manager
or protected files outside the repository. Generate independent random tokens
(e.g. 32 random bytes encoded as hex); never reuse a read token as a writer or
share writers between agents. The server requires both keys, with nonempty JSON
mapping (1–100 agents) and tokens 32–512 characters from `[A-Za-z0-9._~+/=-]`.
Agent IDs match `[A-Za-z0-9][A-Za-z0-9_.-]{0,127}`. The token file must contain
only the token with no trailing newline. The JSON file maps approved IDs to
individual write tokens. Use mode 0600 files in a mode 0700 directory; don't
put secrets in command arguments, shell history, logs or git.

```sh
kubectl -n network-tool create secret generic network-tool-auth \
  --from-file=NETWORK_READ_TOKEN=/private/path/read-token \
  --from-file=NETWORK_AGENT_TOKENS=/private/path/agent-tokens.json
```

Use a private checkout of this folder or a private Kustomize overlay to replace
`unconfigured` in `k8s/kustomization.yaml` with the published digest (`digest:
sha256:...` instead of `newTag`, and correct `newName`). The checked-in base
intentionally has no runnable image tag. Render and review, validate, then apply
only after authorization:

```sh
kubectl kustomize k8s
kubectl apply --dry-run=server -k k8s
kubectl apply -k k8s
kubectl -n network-tool rollout status deployment/network-tool
kubectl -n network-tool get pods,svc,pvc,networkpolicy
```

Startup and liveness use `/healthz` (process responsiveness after configuration
and database initialization); readiness `/readyz` checks SQLite can query the
snapshot table. Neither returns inventory or needs credentials. No public probe
route is needed. Readiness does not assert disk capacity or collector freshness.

## Enable Macro's reader privately

Use an agent-harness image built from a revision supporting this integration.
Macro's selfhost generator imports `macro-private` through `envFrom`; its
`ci/make_secrets.py` preserves existing private keys. Add these three keys to
that private configuration, preserving all other keys:

| Key | Value |
| --- | --- |
| `NETWORK_TOOL_URL` | `http://network-tool.network-tool.svc.cluster.local:8080` (base URL, not status path) |
| `NETWORK_TOOL_TOKEN` | Exact value of `NETWORK_READ_TOKEN` from the central secret, never a writer token |
| `NETWORK_TOOL_ALLOWED_USERS` | Comma-separated exact Macro user IDs (`macro_user_id` from the authenticated user), not display names or Keycloak IDs |

Prefer a private deployment overlay that injects those keys only into
`agent-harness-service` from a dedicated Secret in `macro`, if available.
The existing shared `macro-private` approach distributes the read token to other
Macro services; the network policy limits direct reachability but is not a
substitute for restricting secret access. The following example uses the
existing shared private config and updates only these keys via merge patch
without printing secret values. Prepare a protected JSON patch file with a
`stringData` object containing the three keys/values above, then:

```sh
kubectl -n macro patch secret macro-private --type=merge --patch-file /private/path/network-reader-patch.json
kubectl -n macro rollout restart deployment/agent-harness-service
kubectl -n macro rollout status deployment/agent-harness-service
```

The reader uses HTTP inside the trusted cluster (not encrypted end-to-end);
if that trust boundary is insufficient, require internal TLS before enabling.
Macro checks the authenticated user's exact ID against the allowlist, then
fetches `GET /network/status` with the read bearer token. Empty allowlist denies
all; missing URL/token disables upstream. Keep Macro's existing login gate.
To disable, remove these keys from private config and restart the reader.
To rotate, update the central Secret and restart its deployment, update the
reader's private config and restart it, or update the affected collector's
private writer token and restart it. Expect a brief interruption; removing a
writer ID hides its stored inventory but does not erase it from disk.

## Optional outbound collector ingress — disabled by default

Do not apply `k8s/collector-https.yaml.example` as-is. No hostname or public
exposure is authorized by this repository. Obtain explicit approval for the
public host, collector IDs, ingress access and disclosure of topology to the
central service. Prefer a private HTTPS path/VPN if available. The existing
cluster entry point is `gateway/public`, managed in the separate
`gateway-deploy` repository, with host-specific HTTPS listeners, TLS termination
and cert-manager HTTP-01 (`letsencrypt-prod`). There is no network-tool listener.

An authorized gateway operator must coordinate the following (no changes to
`gateway-deploy` are included here):

1. Assign an approved dedicated DNS hostname pointing to the shared gateway
   address (observed `139.144.165.10`, verify first). Do not reuse Macro's host
   or weaken its OIDC policy.
2. In `gateway-deploy/gateway/gateway.yaml`, add HTTPS listener `network-tool`
   on 443 with that exact hostname, TLS Secret `network-tool-tls` in namespace
   `network-tool`, and `allowedRoutes.namespaces.from: Selector` matching
   `kubernetes.io/metadata.name: network-tool`. Coordinate HTTP-01 challenge
   routing on listener `http`; never route plaintext collector traffic to the
   backend. A redirect in `gateway/migrated-http.yaml` is optional; collectors
   must use HTTPS directly and do not follow redirects.
3. Copy the example outside the repo, replace `APPROVED_HOSTNAME` and
   `APPROVED_AGENT_ID` with approved values, duplicate the exact POST match for
   each approved collector. It includes the Certificate, a narrowly scoped
   TLS ReferenceGrant, the HTTPS-only HTTPRoute and a separate ingress policy
   allowing only the observed public Envoy data-plane pods to TCP 8080.
   The base Kustomization never includes any of these resources.
4. Review authorization: server requires a distinct per-agent Bearer token
   for the matching ID on every POST. Leave `/network/status`, probes, all
   other IDs and methods unrouted. Do not add OIDC redirects or strip/replace
   Authorization; no cookies or browser credentials are needed. Where stable
   collector egress ranges are known, also require an Envoy SecurityPolicy
   allowlist (`clientCIDRs`, verify trusted client IP handling). Review rate
   limits, abuse monitoring and request buffering/body limits before opening
   Internet access; the app rejects bodies over 2 MiB and non-JSON/chunked or
   encoded bodies but is not a DDoS defense. Never log bearer headers or bodies.
5. Validate rendered resources with server dry-run, apply only after approval,
   verify certificate Ready, route Accepted/ResolvedRefs and gateway Programmed.
   Confirm no broader route catches this hostname. TLS terminates at the shared
   Envoy; the backend hop is HTTP restricted by policy. If unacceptable, do not
   expose until backend TLS is provided.

The LAN collector requires Python 3 (standard library only). In its private
service configuration set `NETWORK_TOOL_URL` to the local topology API base
(default `http://127.0.0.1:8000`, unrelated to Macro's reader URL),
`NETWORK_CENTRAL_URL` to the approved HTTPS origin (no path),
`NETWORK_AGENT_ID` and `NETWORK_AGENT_TOKEN` to that collector's ID and writer
secret. Never copy central read credentials to the LAN. Run `python3 collector.py`
as an unprivileged service with restricted environment access; default poll is
60 seconds, request timeout 15 seconds and server freshness 180 seconds.
The collector validates TLS certificates and hostnames, ignores ambient proxies
and refuses redirects. Do not disable verification. Remove the optional route
and gateway ingress policy to revoke public access; separately remove listener,
DNS and TLS resources with the gateway operator.

## Verification

Locally: `python3 -m unittest -v` in this folder; `kubectl kustomize k8s` checks
rendering. CI also runs the actual Gunicorn image with read-only filesystem,
non-root user and temporary writable mounts before publishing.

After an authorized deployment, test from the intended Macro reader pod or
through the authenticated Macro API; unauthorized pods should time out reaching
the Service. An administrator can also use `kubectl -n network-tool port-forward
svc/network-tool 8080:8080` (loopback only; port-forward bypasses normal network
policy and is not a policy test). Use a private HTTP client configuration for
bearer headers, not command-line tokens; don't print inventory in shared logs.
Check:

- `/healthz` and `/readyz` return 200; unauthenticated `/network/status` returns
  401, correct read token returns 200, writer token returns 401.
- A synthetic approved collector POST with `{"devices":[],"edges":[]}` returns
  200; read token or another agent's token returns 401. Do not overwrite a real
  agent's snapshot for testing. Verify receipt and freshness via reader; after
  180 seconds without updates the agent becomes offline. Restart central pod
  and confirm snapshot persists.
- Through Macro's existing `/cognition/network/status` proxy path, an
  authenticated allowlisted user can read status; a non-allowlisted user gets
  403. When URL/token are unset, an otherwise allowed user gets 503.
- If optional exposure is enabled, verify valid HTTPS POST succeeds and wrong
  credentials return 401; public GET status/probes, other agent IDs and wrong
  methods must not reach the backend (expect gateway 404/denial). Plain HTTP
  must not forward to it. Check using approved synthetic data only.
