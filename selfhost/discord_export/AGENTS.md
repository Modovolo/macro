# Selfhost Discord export service

This fork-only service runs in its own namespace. It is not part of the hosted
Macro Rust services or the image build matrix: Kustomize mounts the Python
sources into a pinned-major Python runtime. Export workers use the versioned
DiscordChatExporter image.

- `server.py`: HTTP adapter; validates Macro bearer identity using the existing
  authentication service. Cookies and request-supplied owner IDs never authorize.
  Checks bot credentials against Discord before saving.
- `service.py`: account ownership, ordered seven-day batches, adaptive date splitting, expiry,
  cancellation, replay-safe result delivery and fixed Kubernetes job templates.
- `kube.py`: namespace-scoped Kubernetes transport.
- `deliver.py`: job result upload; this container never receives a bot token.
- `openapi.json`: public wire contract. Run `bunx orval --config
  orval.config.ts` here to regenerate the frontend client. Do not hand-edit it.
- `bootstrap.yaml`: one-time admin setup; separate API and CI namespace Roles.
- `resources.yaml`, `kustomization.yaml`: isolated RBAC, PVC, API and ConfigMap.
  The root selfhost deploy script applies this overlay and restarts the API so
  fixed-name ConfigMap changes take effect.

Credentials live only in namespace Secrets, never in SQLite, browser storage,
logs or agent prompts. SQLite contains account hashes, job metadata and raw
results (maximum 1 MiB per batch, seven-day retention after completion).
A run covers up to ten years in initial seven-day ranges; timeout or size failures
split a range until one day. Other failures pause the run for explicit resume.
The reaper progresses jobs even when no browser polls. Its PVC and bot connection Secrets are
persistent; deleting the namespace destroys them. Cluster administrators retain
access to these resources. No encryption-at-rest guarantee is made by this code.
Jobs have no service-account token and cannot launch other jobs.

Checks:
- `python3 -m unittest discover -s selfhost/discord_export -v` from repo root.
- `kubectl kustomize selfhost/discord_export` (offline rendering only).
- Web check, archive tests and the private-connection browser flow.
- Re-render Caddy from `selfhost/k8s/render.py` after routing changes.
- Live cluster, Discord permissions and connected telemetry require a separately
  authorized deployment/export; do not use real credentials in tests.
