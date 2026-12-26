# Macro on LKE (demo deploy)

Runs upstream Macro's **local stack** (`cargo x stack up --no-doppler`) on the
LKE cluster at `https://macro.modovolo.com`, in namespace `macro`. It is not pinned to
a node pool.

It is demo-grade. LocalStack stands in for AWS **and forgets its queues and KMS
keys when it restarts** (files and DynamoDB tables are kept, see *File storage*). Microsoft and Stripe are emulated or stubbed; AI models are too until real keys are set (see *AI*). Sign-in is
Google only: this build returns email sign-in codes to the browser
(`authentication_service/return_passwordless_code`), so FusionAuth refuses them.
Sign-in and service keys are private (`Secret/macro-private`), but LocalStack
accepts anyone. **That is why the whole host sits behind the Keycloak gate
(Envoy OIDC, `SecurityPolicy macro-login` in `base/gateway.yaml`)**. Never remove it. Call links
(`/dss/call/join/<token>`) and the separately authenticated Gmail Pub/Sub webhook skip it.

## Checking the login gate

Run `python3 selfhost/k8s/ci/check_oidc.py` with an HTTP/2 build of curl.
A fresh navigation should redirect to sign-in. Unauthenticated background
requests with browser fetch metadata and WebSocket upgrades should return
401 without creating login cookies. As with the daemon in `c1bb160aca5`,
these requests cannot complete an interactive redirect.

Repeated redirects leave nonce and PKCE cookies that can exhaust Envoy's
HTTP/2 header limit (`http2.too_many_headers`). If a browser is already
affected, close all tabs for this host and wait ten minutes for old cookies
to expire, or clear site data for this host. Start again from the home page.
New sign-in attempts have five minutes to complete.

## Layout

Branches on the fork:
- **`main`** mirrors upstream `main` exactly. Only `selfhost: release`
  fast-forwards it; never commit to it.
- **`selfhost`** (the default branch) is upstream plus `selfhost/` and
  `.github/workflows/selfhost-*.yml`, paths upstream never touches, so merging
  upstream never conflicts. Make changes here (or in PRs into it); builds and
  deploys come from it.

| Path | What |
| --- | --- |
| `generated/` | Upstream-generated local config (env, Caddyfile, kickstart, portmap), see *Regenerating* |
| `render.py` | Rewrites `generated/` for k8s: public URLs → `https://macro.modovolo.com`, Caddy → plain HTTP and k8s service names, env → `Secret/macro-env` |
| `gen_services.py` | Generates `base/services.yaml` (one Deployment + Service per app service) |
| `base/` | Kustomize base: `infra.yaml` (Postgres, FusionAuth, Redis, Kafka, OpenSearch, LocalStack, Mailpit, OpenBao), `storage.yaml` (file storage), `livekit.yaml` (calls), `services.yaml`, `edge.yaml` (Caddy), `gateway.yaml` (Gateway API routes + Keycloak gate), `certificates.yaml` (TLS), `init-job.yaml` |
| `overlays/lke/` | LKE overlay without node pinning. Image tags are set per deploy (`overlays/.deploy`, gitignored) |
| `images/` | Dockerfiles, `build.sh` (build + push `docker.io/jmarji/macro-*:<tag>`), `tag.sh` |
| `ci/` | `bootstrap.sh` + `deployer-rbac.yaml`: one-time cluster setup for CI. `make_secrets.py`: `Secret/macro-private` (`--ai`: model keys). `grant_pro.sh`: the Professional role. `setup_storage.py`: buckets + `Secret/macro-storage` |

Request flow: Envoy Gateway (TLS, Keycloak gate) → `proxy` (Caddy: upstream's
router + static web bundle at `/app`) → services.

Bring-up order is handled by:
- **`Job/macro-init`**: creates the DB and runs sqlx migrations, creates the
  OpenSearch indices, and waits for the FusionAuth kickstart. `deploy.sh`
  re-creates it on every deploy.
- **LocalStack's `provision` sidecar**: runs upstream's `localstack-provision`
  on every LocalStack start, because LocalStack keeps no state.
- **`macro-init`'s first container** creates upstream's Kafka topics.

- **`aws-gateway`'s `provision` sidecar**: the same, for the DynamoDB tables.

Services crash-loop until their dependencies are up. That is expected, and
they settle on their own.

## Saved part reviews

Project Dex can route a saved part review through a private Core service. The
self-hosted agent reads an optional projected volume at startup. ConfigMap
`large-marg-macro` supplies `enabled` (the string `true` to activate),
`endpoint` (the full HTTPS chat completions URL) and `tls.crt` (the public
service certificate). A Secret of the same name supplies `key`. Keep these
out of frontend configuration. Restart the agent service on key or certificate
rotation. A missing or invalid configuration disables review.

The endpoint requires a person and uses their connected Fleet server. It sends
a question and selected measurements and settings for advice only. It does
not send STL bytes to the model or offer printer actions. Ordinary chats are
unaffected.

## Orchestration workspace

Apply MacroDB migration `20261224180100_orchestration_workspaces.sql` via
the updated macro-init job before deploying the agent service, then release
the web client. The private workspace endpoint requires signed-in user
access and supports GET and PUT under `/cognition/orchestration/workspace`.
Allow up to 4 MiB for PUT. The service checks due reviews every 15 seconds
using PostgreSQL row locks. Existing session log subscriptions carry live
events. No additional public listener or Core credentials are required.

Planning uses the private Core transport for saved part reviews. Keep
`enabled` set to `true` in the `large-marg-macro` ConfigMap. For a scoped
rollout, store a JSON array of canonical lowercase Macro user IDs (including
the `macro|` prefix) in the `planning-users.json` key of the existing
`large-marg-macro` Secret. Keep the private roster out of source control.
Set `planning-enabled` to the string `allowlist` in the ConfigMap and
restart the agent service after any change. Missing or invalid rosters
deny planning in this mode. Test both a listed and an unlisted login.

Missing or false `planning-enabled` disables planning. The legacy string
`true` grants every signed-in person inference access regardless of the
roster. Program tokens are always refused. Operator grants are independent.

Open `/orchestrator` from the signed-in navigation or use the **LM** tab
at the right edge. Ask for a two-step plan, inspect the proposed recipient
and instructions, and start one task with an eligible test agent. Check
that a pending tool call can be denied, a result can be accepted, and the
second task remains unstarted until explicitly approved. Verify the linked
session in Agents. To suspend new plans, disable `planning-enabled` and
restart the agent service. Already started sessions run independently.

Check that an accepted report survives reload, another account cannot
read it and an expired scheduled review appears once in Needs me. Check
that Draft routine opens disabled with no triggers. To roll back, revert
web before the service and retain the additive workspace table. Older web
builds only display their browser-local conversations. Stop active routines
separately if necessary.

See [workspace behavior and privacy](../../docs/agent-guide/orchestrator.md).

## GovLove integration page

The proxy build enables **Settings → Integrations → GovLove**. Set `team_id`
(a positive integer), `project_id` (a Macro project UUID), and `govlove_url`
(an HTTPS origin) in `base/govlove-integration.json` or a deployment overlay.
These values are visible to users behind the Macro login and contain no secrets.
Match the team and project to GovLove's `MACRO_GOVLOVE_TEAM_ID` and
`MACRO_PROJECT_ID`; configure `MACRO_API_KEY` separately in GovLove, never in
this ConfigMap. The page reads this deployment mapping, not live GovLove state,
so it cannot verify that the values match or that the key and access work.
The self-hosted storage endpoint is under `/dss`; configure GovLove's Macro
storage and web URLs appropriately for the environment. No deployment is
performed by editing these files.

## Gmail push notifications

The Gmail topic uses an authenticated Pub/Sub push subscription to
`https://macro.modovolo.com/email/gmail/webhook`, with audience
`macro-gmail-webhook` and the `macro-gmail-push@modovoloproject.iam.gserviceaccount.com`
push identity. Its exact-path gateway policy checks the Google signature, issuer,
audience, verified email and service-account email; keep the rest of the site
behind Keycloak. Grant Gmail's publisher account permission on the topic and
Pub/Sub permission to mint tokens for the push identity.

macrod pairs and connects with its own bearer token, so route `macro-macrod`
exempts only its paths from Keycloak: pairing create/claim, `/dss/harnesses/me`,
the trigger event stream and `/agent-harness/runtime/ws`. Pairing approval stays
behind login. Point macrod's `[macro]` URLs at `https://macro.modovolo.com`.

The inbox's up-to-date status reflects backfill completion and account health,
not whether push notifications are arriving. Check subscription delivery
errors and the gateway policy if new messages stop syncing.

## File storage

`aws-gateway` answers at LocalStack's address, `http://localstack:4566`. It sends
files to Linode Object Storage (through S3Proxy), DynamoDB calls to `dynamodb`
(on a volume), and the rest to LocalStack (`localstack-core`). Linode sends no
upload events, so the gateway queues the ones Macro needs.

`ci/setup_storage.py` creates the buckets and saves the key. Re-run it after an
upgrade that adds a bucket, or with `--new-key` to change the key.

## Calls

`livekit` runs on a node's own network. Browsers need to reach the nodes of the pinned
pool on UDP 7882 (or TCP 7881). Its secret comes from `ci/make_secrets.py`: run that
before the first deploy that includes it. Recording and transcription are not set up.

## AI

Chat and in-process agents (`@macro`, agents set to "In Macro", routines) run
in `agent-harness-service` and need only model keys. Until those are set, Gemini
calls go to `model-emulator`, which answers with a canned reply, and every other
provider fails on a placeholder key.

```bash
ci/make_secrets.py --ai             # prompts for each key (blank keeps it), then restarts the services
ci/grant_pro.sh you@example.com     # after their first sign-in: unlocks Claude and GPT
```

A Gemini key also points Gemini back at Google. Free accounts get Gemini only, and
without Stripe only `ci/grant_pro.sh` makes an account Professional, which
unlocks the Claude, GPT and other models.

## Image tags

Each of the eight images gets a tag derived from its own committed Git inputs.
Run `images/tag.sh` for the complete JSON map or `images/tag.sh HEAD proxy` for
one tag. CI publishes `images.json` as a workflow artifact and lists the build
or reuse decision for each image in the job summary.

The first release with this format needs all eight images. After that, a web
source change typically builds only the proxy, an agent service change builds
only services, and a Kubernetes manifest change can reuse every image. Shared
inputs can invalidate multiple images. Update `images/plan.py` and its tests
when adding build inputs. Keep `.github/workspace-dep-closures.json` current
when changing Rust dependencies. Run `python3 -B images/test_plan.py` to check
selection without Docker or Kubernetes.

CI checks Docker Hub before scheduling each build. Use `force` to rebuild
selected application images. When testing a subset, set `deploy=false`
unless all remaining tags already exist. Deployment checks registry access
to the complete map before changing the cluster.

### Proxy and services caches

CI builds the source-free tools stage once per Dockerfile prefix, publishes
it under `tools-<hash>` in the corresponding image repository and uses its
digest for the application build. Change the stage before `# End toolchain`
to refresh the tools. Local builds use the same stage inline.

Bun installs from manifests, patches and lockfiles before source is copied.
This layer can be reused on a warm Docker builder. Across hosted runners,
Actions caches the proxy's keyed WebAssembly packages and the services
image's Rust sccache files separately by toolchain. Rust cache storage is
limited to 2 GB. Each image tag has one cache entry per toolchain. Exact
matches skip export and upload. New tags seed from the latest compatible
entry. Hosted runners check free space before removing preinstalled tools
and use fast gzip for registry pushes. Planning and deployment use sparse
checkouts, so keep the workflow paths aligned with any new files needed by
the planner, manifests or render scripts. Cache misses and transfer failures allow a cold build.
Check the compiler statistics and package cache messages in the build log.

## CI (GitHub Actions on the fork)

Deploys are deliberate: upstream tags releases several times a day, and we
only take the notable ones. Nothing runs on a schedule or on push.

- **`selfhost: release`** (run by hand, input `release` = upstream tag such as
  `v2026.12.1.2`, or `latest`): merges that tag into `selfhost`, re-disables
  upstream's workflows, fast-forwards `main` to upstream `main`, then builds
  and deploys the merge.
- **`selfhost: build & deploy`** (called by the above, or by hand with a `ref`
  to redeploy, e.g. after a manifest change): builds missing images in
  parallel on hosted runners, pushes them, then runs `deploy.sh` in environment
  `selfhost`. It waits for `macro-init` and every rollout, and dumps pods and
  events on failure.
- **`selfhost: disable upstream workflows`**: disables every non-`selfhost-`
  workflow and cancels their pending runs. Upstream's workflows need
  upstream's runners, secrets and cloud accounts.

Setup (one-time):

1. Prerequisites below (DNS, Keycloak redirect URI). Set the fork's default
   branch to `selfhost`: GitHub only offers "Run workflow" for workflows on
   the default branch.
2. `ci/bootstrap.sh /some/private/path/macro-deployer.kubeconfig`, with your
   admin context. It creates the namespace, the gate secret (prompts for the
   `macro` client secret), and a
   ServiceAccount limited to namespace `macro`, and writes its kubeconfig.
   Then `ci/make_secrets.py`: private keys, and the Google OAuth client (it prompts).
   Then `ci/setup_storage.py`: the Linode Object Storage key (it prompts).
   Then `ci/make_secrets.py --ai`: model provider keys (see *AI*).
3. Repo secrets: `DOCKERHUB_USERNAME`, `DOCKERHUB_TOKEN` (a Docker Hub access
   token with read/write), `SYNC_TOKEN` (fine-grained PAT on this repo:
   Contents + Workflows read/write).
   Environment `selfhost` secret: `KUBE_CONFIG` = `base64 -w0` of the
   kubeconfig. Then delete the file.
4. Run **selfhost: disable upstream workflows** once by hand.

## Deploy by hand

```bash
images/build.sh                 # all images; or e.g. images/build.sh services proxy
./deploy.sh                     # resolve the complete map from HEAD
```

Build from a clean checkout so the Docker context matches the committed
inputs. Sign in to Docker Hub before using private images. To redeploy a
saved release, check out its matching manifests and run
`IMAGE_TAGS="$(cat images.json)" ./deploy.sh`. For an older release with
one shared tag use `TAG=abc123 ./deploy.sh`. Supply only one override. In CI, a ref that predates the
image planner requires an existing shared `tag` for rollback.

Prerequisites (one-time):
- DNS: `macro.modovolo.com` and `macro-auth.modovolo.com` A → `139.144.165.10`
  (the Envoy Gateway's NodeBalancer).
- Google Cloud: an Internal OAuth web client, with the Calendar, Gmail and People
  APIs on and redirect URIs `https://macro-auth.modovolo.com/oauth2/callback` and
  `https://macro.modovolo.com/auth/oauth2/google/callback`.
- Keycloak (`ghn.modovolo.com`, realm `workspace`): a confidential client
  `macro` with only the standard flow on (PKCE S256), redirect URI
  `https://macro.modovolo.com/oauth2/callback`, and an Audience mapper adding
  `macro` to its tokens.
  `ci/bootstrap.sh` asks for its secret.

## Regenerating `generated/`

When upstream changes its local env, routes or kickstart:

```bash
\cd "$(git rev-parse --show-toplevel)"
mkdir -p /tmp/shim && printf '#!/bin/sh\necho macro.modovolo.com\n' > /tmp/shim/hostname && chmod +x /tmp/shim/hostname
mkdir -p /tmp/fakebins && for b in $(sed -n 's/^ARG BINS="\(.*\)"/\1/p' selfhost/k8s/images/services.Dockerfile); do
  touch /tmp/fakebins/$b; chmod +x /tmp/fakebins/$b; done
PATH=/tmp/shim:$PATH MACRO_LOCAL_DRY_RUN=1 cargo x stack up --no-doppler --no-computers --traces off --binaries-dir /tmp/fakebins
cp -r infra/local/generated/macro/{local.generated.env,kickstart,proxy,portmap.json} selfhost/k8s/generated/
```

The fake bins only satisfy an existence check. The dry run prints commands
instead of running them. Don't copy the `*.pem` files (they are
gitignored and unused). Commit; CI rebuilds and redeploys. Regenerating is
manual: when upstream adds or renames an env var, services fail on start-up
until it is done. Review the diff before copying: only use the no-Doppler
local defaults, never copy per-service RPC credentials, private PEMs, or an
operator's real env. Run `python3 selfhost/k8s/render.py` and
`python3 selfhost/k8s/gen_services.py`, then `kubectl kustomize --load-restrictor
LoadRestrictionsNone selfhost/k8s/overlays/lke` (keep the output private).

### Upgrade from before the 2026-12-18 merge

Before deploying:

1. Run `ci/make_secrets.py` again. It adds random `TEAMMATES_OPERATOR_KEY`
   and `DEADSIMPLE_WEBHOOK_SECRET` to `macro-private` without rotating existing
   credentials. The fake mailbox vendor and email service share the latter.
   `deploy.sh` refuses missing or empty required private keys and the two new
   known public defaults before
   applying anything. Do not use the upstream local operator/webhook defaults.
2. Run `ci/setup_storage.py` again to create and map `local-teammate-runtime`
   (the key must have access to the new bucket). The bucket stays empty while
   teammate computers are unsupported. Team-join notification delivery stays off.
3. Build the updated `services`, `proxy` and `init` images along with the other
   images for the release tag. The new event-stream service serves
   `/dss/events/*` and `/dss/webhook/events/stream` through Caddy, preserving
   the existing gateway authentication policies. The latter remains the macrod
   bearer-token route. No new public Service or login exemption is needed.
4. After rollout, verify both LocalStack provision sidecars are ready. The
   upstream init binary now creates the browser-proxy and IMAP encryption
   aliases and the asymmetric P-256 Passwords JWT signing alias. LocalStack
   still loses its keys on restart; existing encrypted IMAP/browser credentials
   may need to be entered again. Do not use these for durable secrets.

Passwords now signs through KMS instead of the old local RSA PEM. The k8s
stack does not run upstream's Docker-specific vault bootstrap automatically.
Before using Passwords, an administrator must update OpenBao's trust for all
existing teams and the scoped provisioner, preserving the existing volumes:

- Copy `passwords-jwt.public.pem` from the `provision` container of
  `deployment/localstack` (Service `localstack-core`, under
  `/repo/infra/local/generated/macro/`); verify it is
  P-256 with `openssl pkey -pubin -in <pem> -text -noout`.
- In a private temporary directory (mode 0700, files mode 0600), copy
  `/openbao/file/bootstrap.json` from the OpenBao pod and port-forward the
  OpenBao Service to localhost:8200. Obtain existing team IDs from Postgres
  (`SELECT id FROM team ORDER BY id`).
- Run upstream `infra/local/openbao/bootstrap.py` with `--address
  http://127.0.0.1:8200 --init-file <private-bootstrap-json> --team-id <uuid>`
  (repeat for each team), `--jwt-public-key <pem> --jwt-alg ES256 --jwt-issuer
  macro-local-passwords --provisioner-public-key <pem> --provisioner-alg ES256
  --provisioner-issuer macro-local-passwords`. Repeat after LocalStack key
  loss; remove temporary bootstrap credentials when done. See
  [upstream vault instructions](../../infra/local/openbao/README.md).
  Until bootstrapped, vault logins fail closed; never restore the old RSA key.

FusionAuth kickstart is first-start only; the regenerated webhook timeout
changes do not update a retained FusionAuth database. If needed, update the
create/delete user webhook timeouts in FusionAuth administration to 5s connect,
15s create read and 30s delete read. Keep Google-only sign-in and the login gate.

## Not working (by design, for a demo)

- Sandboxed agents (`@coder`), "computers" and agent teammates: the agent
  harness wants a Docker socket (or Daytona, which would need the harness's
  egress reachable from the internet), and teammates also need PostHog.
- Microsoft and email-code sign-in: off. Mail lands in Mailpit, readable with
  `kubectl -n macro port-forward deploy/mailpit 8025`.
- Analytics proxy (`/i/*`): not deployed, so requests there get 502, which is harmless.
- Real email and payments: stubbed.


## Fleet and Project Dex

`FLEET_MCP_URL` (in `render.py`) is the fleet the Fleet page shows. Each person
connects it under Settings → Integrations; Macro holds no fleet credential of
its own.

The proxy serves the private project index at `/project-dex-data/` from
`portal-web` in the `portal` namespace (`/dex/*.json` and pictures), behind the
same login as the app. It drops cookies and tokens on the way and refuses
requests with an `Origin` header. Its content is private: never commit it here.
If that service is missing, only the Project Dex page fails.

## Discord exports

Before the first deploy of this feature, a cluster administrator must run
`kubectl apply -f selfhost/discord_export/bootstrap.yaml` from the repository
root. New installations do this through `ci/bootstrap.sh`. Existing CI
kubeconfigs retain their identity; the new namespace RoleBinding grants only
ConfigMap, PVC, Service and Deployment management there, not bot Secret access.
The normal workflow never applies namespaces or RBAC for this feature.

The build/deploy workflow applies `../discord_export` in the isolated
`macro-discord-export` namespace before the Macro rollout. Its API authenticates
Macro bearer tokens through authentication-service, saves account-private bot
connections as Kubernetes Secrets, and launches bounded DiscordChatExporter
Jobs. No Docker socket or Kubernetes access is granted to the Macro app or
export workers. The API's Role is restricted to Jobs and Secrets in that
namespace; its service account must not be granted permissions elsewhere.

The new namespace needs dynamic PVC provisioning and access to Kubernetes,
authentication-service, Discord and the container registry. Its 1 GiB PVC retains
job metadata and temporary results across restarts. Jobs expire after completion;
the API retains completed batch results for seven days after a run finishes.
Each result is capped at 1 MiB; saving and releasing completed batches frees
raw storage for large runs. Bot credentials persist until the
account disconnects them; cluster administrators can access the namespace
Secrets. Existing Macro account deletion does not currently send a cleanup
event to this fork-only service; disconnect the bot before deleting an account.
Credential deletion must not delete saved Macro documents.

Sources and offline checks: [Discord export service](../discord_export/AGENTS.md).
A real export requires bot View Channel, Read Message History and Message Content
Intent. Provisioning and end-to-end telemetry are not verified by offline tests.

### Harness operator access

The agent service projects the optional large-marg-control Secret into the existing private review mount. Its operators.json maps canonical lowercase user IDs (including the macro| prefix) to separate operator bearer keys. The matched Core access.json assigns each key an opaque actor, allowed applications and an optional management grant. Use the Core operator provisioning script with a private roster. Keep both files out of source control.

The operator proxy uses the mounted review client and its pinned TLS certificate. Saved-part review must be enabled. Planning can remain disabled. Restart both services after a credential change. Verify a report-only login and confirm that an unlisted login cannot read reports. The server rejects program runs and sends only the selected operator credential to Core. Browser clients never receive it.
