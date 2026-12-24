#!/bin/sh
# One-shot bring-up (the k8s equivalent of bring_up_infra's init steps).
# Idempotent: safe to re-run after upgrades to apply new migrations/indices.
set -eu
log() { echo "[macro-init] $*"; }
wait_for() { # name cmd...
  name=$1; shift
  i=0
  until "$@" >/dev/null 2>&1; do
    i=$((i+1)); [ $i -gt 180 ] && { log "timed out waiting for $name"; exit 1; }
    sleep 5
  done
  log "$name ready"
}

: "${DATABASE_URL:?}" "${OPENSEARCH_URL:?}"
wait_for postgres pg_isready -d "$DATABASE_URL"
log "creating database"
sqlx database create
log "running migrations (concurrent index builds may wait for old database snapshots)"
(cd /repo/crates/macro_db/macro_db_client && sqlx migrate run)
log "migrations complete"

wait_for opensearch curl -fsS --max-time 5 "$OPENSEARCH_URL/"
log "creating search indices"
(cd /repo/infra/stacks/opensearch/helpers && ENVIRONMENT=local DRY_RUN=false bun run scripts/create_indices.ts)

wait_for fusionauth curl -fsS --max-time 5 "${FUSIONAUTH_BASE_URL:-http://fusionauth:9011}/api/status"
# The kickstart's last request creates this identity provider (fusionauth::wait_ready).
wait_for "fusionauth kickstart" curl -fsS --max-time 5 -o /dev/null -H "Authorization: $FUSIONAUTH_API_KEY" \
  "${FUSIONAUTH_BASE_URL:-http://fusionauth:9011}/api/identity-provider/77777777-7777-4777-8777-777777777777"
log "done"
