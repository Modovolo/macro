# syntax=docker/dockerfile:1
# All Macro Rust services + local emulators in one image (like upstream's
# services_bundle), built with the same bins/features `cargo x stack up` uses.
# Build through selfhost/k8s/images/build.sh to supply the manifest context.
ARG TOOLCHAIN=tools
FROM denoland/deno:2.9.6 AS deno
FROM oven/bun:1.3.5 AS bun

FROM rust:1.94.0-trixie AS tools
RUN apt-get update && apt-get install -y --no-install-recommends \
      cmake clang libclang-dev protobuf-compiler pkg-config libssl-dev \
    && rm -rf /var/lib/apt/lists/*
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
# Use the image's toolchain instead of rust-toolchain.toml (which would pull
# iOS/Android std libs we don't need). Same version.
ENV RUSTUP_TOOLCHAIN=1.94.0 SQLX_OFFLINE=true CARGO_PROFILE_DEV_DEBUG=0
ARG SCCACHE_VERSION=v0.15.0
ARG SCCACHE_SHA256=782d2b5dd7ae0a55ebe368ab258114d0928d019ac2d949ab85d5d02f3926709e
RUN archive=sccache-${SCCACHE_VERSION}-x86_64-unknown-linux-musl \
    && curl --retry 4 -fsSL "https://github.com/mozilla/sccache/releases/download/${SCCACHE_VERSION}/$archive.tar.gz" -o /tmp/sccache.tgz \
    && echo "$SCCACHE_SHA256  /tmp/sccache.tgz" | sha256sum -c - \
    && tar -xzf /tmp/sccache.tgz --strip-components=1 -C /usr/local/bin "$archive/sccache" \
    && rm /tmp/sccache.tgz && sccache --version
ENV RUSTC_WRAPPER=/usr/local/bin/sccache CARGO_INCREMENTAL=0 SCCACHE_DIR=/compiler SCCACHE_CACHE_SIZE=2G
# End toolchain
FROM ${TOOLCHAIN} AS builder
WORKDIR /app
COPY --from=manifests . .
RUN bun install --frozen-lockfile && cd packages/sdk && bun install --frozen-lockfile
COPY . .
ARG BINS="authentication_service connection_gateway_service contacts_service document_storage_service event_stream_service document_upload_finalizer_local_worker email_service pubsub_workers seed_cli gmail_emulator outlook_emulator model_emulator capsolver_emulator agent_mailbox_fake_vendor calendar_service notification_service static_file_service unfurl_service image_proxy_service search_processing_service agent_harness_service whatsapp_session_service"
RUN --mount=type=cache,target=/usr/local/cargo/registry,sharing=shared \
    --mount=type=cache,target=/usr/local/cargo/git/db,sharing=shared \
    --mount=type=cache,target=/app/target,id=macro-k8s-target,sharing=locked \
    --mount=type=cache,target=/compiler,id=macro-services-v1,sharing=locked \
    <<'BUILD'
#!/bin/bash
set -euo pipefail
# cc-rs also wraps native compiler probes when RUSTC_WRAPPER is named
# sccache. Keep caching Rust only, leaving C/C++ probe output untouched.
export RUSTC_WRAPPER=/tmp/rust-cache
printf '%s\n' '#!/bin/sh' 'exec /usr/local/bin/sccache "$@"' > "$RUSTC_WRAPPER"
chmod +x "$RUSTC_WRAPPER"
args=(build --features authentication_service/return_passwordless_code,authentication_service/no_rate_limit,search_processing_service/no_pdf)
for b in $BINS; do args+=(--bin "$b"); done
if cargo "${args[@]}" 2>&1 | tee /tmp/cargo.log; then
    sccache --show-stats
    sccache --stop-server
else
    # On intermittent wrapper launch failures, reuse Cargo's completed work.
    grep -Fq 'could not execute process `/tmp/rust-cache ' /tmp/cargo.log || exit 1
    echo "Could not start sccache. Retrying once with rustc." >&2
    RUSTC_WRAPPER= cargo "${args[@]}"
fi
mkdir -p /out
for b in $BINS; do cp "target/debug/$b" /out/; strip "/out/$b"; done
BUILD

# Runtime = upstream docker/Dockerfile.runtime + the binaries baked in.
FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates dumb-init curl docker-cli git \
    && apt-get clean && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=deno /usr/bin/deno /usr/local/bin/deno
ENV DENO_BINARY=/usr/local/bin/deno PORT=8080
COPY --from=builder /out/ /app/out/
EXPOSE 8080
ENTRYPOINT ["dumb-init", "--"]
