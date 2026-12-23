# syntax=docker/dockerfile:1
# One-shot / sidecar tooling for bring-up, reusing upstream's own code:
#   - sqlx-cli + crates/macro_db/macro_db_client/migrations (db::migrate)
#   - bun + infra/stacks/opensearch/helpers           (opensearch::provision_indices)
#   - xtask_local `localstack-provision`              (S3/SQS/DynamoDB/KMS)
# Build from the macro repo root:
#   docker buildx build --build-context k8s=selfhost/k8s -f selfhost/k8s/images/init.Dockerfile -t jmarji/macro-init:<tag> .
FROM oven/bun:1.3.5 AS bun

FROM rust:1.94-trixie AS builder
RUN apt-get update && apt-get install -y --no-install-recommends cmake clang protobuf-compiler \
    && rm -rf /var/lib/apt/lists/*
ENV RUSTUP_TOOLCHAIN=1.94.0 SQLX_OFFLINE=true CARGO_PROFILE_DEV_DEBUG=0
RUN --mount=type=cache,target=/usr/local/cargo/registry,sharing=shared \
    cargo install sqlx-cli --version 0.8.6 --locked --no-default-features --features rustls,postgres
WORKDIR /app
COPY . .
RUN --mount=type=cache,target=/usr/local/cargo/registry,sharing=shared \
    --mount=type=cache,target=/app/target,id=macro-k8s-xtask-target,sharing=locked \
    cargo build -p xtask_local && cp target/debug/xtask_local /usr/local/bin/ && strip /usr/local/bin/xtask_local

FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl postgresql-client \
    && rm -rf /var/lib/apt/lists/*
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
COPY --from=builder /usr/local/cargo/bin/sqlx /usr/local/bin/sqlx
COPY --from=builder /usr/local/bin/xtask_local /usr/local/bin/xtask_local
ENV MACRO_REPO_ROOT=/repo
WORKDIR /repo
COPY crates/macro_db/macro_db_client/migrations crates/macro_db/macro_db_client/migrations
COPY infra/stacks/opensearch/helpers infra/stacks/opensearch/helpers
RUN cd infra/stacks/opensearch/helpers && bun install --frozen-lockfile
COPY --from=k8s generated/portmap.json infra/local/generated/macro/portmap.json
COPY --from=k8s images/init/ /usr/local/bin/
