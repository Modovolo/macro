# syntax=docker/dockerfile:1
# All Macro Rust services + local emulators in one image (like upstream's
# services_bundle), built with the same bins/features `cargo x stack up` uses.
# Build from the macro repo root:
#   docker buildx build -f selfhost/k8s/images/services.Dockerfile -t jmarji/macro-services:<tag> .
FROM denoland/deno:2.9.6 AS deno
FROM oven/bun:1.3.5 AS bun

FROM rust:1.94-trixie AS builder
RUN apt-get update && apt-get install -y --no-install-recommends \
      cmake clang libclang-dev protobuf-compiler pkg-config libssl-dev \
    && rm -rf /var/lib/apt/lists/*
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
# Use the image's toolchain instead of rust-toolchain.toml (which would pull
# iOS/Android std libs we don't need). Same version.
ENV RUSTUP_TOOLCHAIN=1.94.0 SQLX_OFFLINE=true CARGO_PROFILE_DEV_DEBUG=0
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile && cd packages/sdk && bun install --frozen-lockfile
ARG BINS="authentication_service connection_gateway_service contacts_service document_storage_service event_stream_service document_upload_finalizer_local_worker email_service pubsub_workers seed_cli gmail_emulator outlook_emulator model_emulator capsolver_emulator agent_mailbox_fake_vendor calendar_service notification_service static_file_service unfurl_service image_proxy_service search_processing_service agent_harness_service whatsapp_session_service"
RUN --mount=type=cache,target=/usr/local/cargo/registry,sharing=shared \
    --mount=type=cache,target=/usr/local/cargo/git/db,sharing=shared \
    --mount=type=cache,target=/app/target,id=macro-k8s-target,sharing=locked \
    cargo build $(for b in $BINS; do printf -- '--bin %s ' "$b"; done) \
      --features authentication_service/return_passwordless_code,authentication_service/no_rate_limit,search_processing_service/no_pdf \
    && mkdir -p /out && for b in $BINS; do cp target/debug/$b /out/ && strip /out/$b; done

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
