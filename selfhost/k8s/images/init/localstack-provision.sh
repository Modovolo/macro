#!/bin/sh
# Sidecar in the LocalStack pod: LocalStack keeps no state across restarts, so
# (re)provision upstream's buckets/queues/tables/keys whenever the pod starts.
set -u
until curl -fsS http://localhost:4566/_localstack/health >/dev/null 2>&1; do sleep 2; done
until xtask_local localstack-provision; do echo "provision failed; retrying"; sleep 5; done
echo "[localstack-provision] done"
touch /tmp/provisioned
exec sleep infinity
