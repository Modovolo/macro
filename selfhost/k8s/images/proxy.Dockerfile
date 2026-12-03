# syntax=docker/dockerfile:1
# Caddy single-origin proxy + the static web bundle, built the way
# `cargo x stack up` builds its headless frontend (frontend::build_static).
# Build from the macro repo root:
#   docker buildx build --build-context k8s=selfhost/k8s -f selfhost/k8s/images/proxy.Dockerfile -t jmarji/macro-proxy:<tag> .
FROM oven/bun:1.3.5 AS bun

FROM rust:1.94-trixie AS web
RUN apt-get update && apt-get install -y --no-install-recommends binaryen clang \
    && rm -rf /var/lib/apt/lists/*
# Debian's just is too old for apps/web/justfile (`[parallel]`); upstream gets
# a current one from nix.
ARG JUST_VERSION=1.59.0
ARG JUST_SHA256=409044617b6f06517c1035e55ca38c8c856ff8b650e41bc2aa1ef82d5903a23e
RUN curl -fsSL -o /tmp/just.tgz https://github.com/casey/just/releases/download/${JUST_VERSION}/just-${JUST_VERSION}-x86_64-unknown-linux-musl.tar.gz \
    && echo "${JUST_SHA256}  /tmp/just.tgz" | sha256sum -c - \
    && tar -xzf /tmp/just.tgz -C /usr/local/bin just && rm /tmp/just.tgz && just --version
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
RUN ln -s /usr/local/bin/bun /usr/local/bin/bunx
ENV RUSTUP_TOOLCHAIN=1.94.0
RUN rustup target add wasm32-unknown-unknown \
    && curl -fsSL https://github.com/rustwasm/wasm-pack/releases/download/v0.13.1/wasm-pack-v0.13.1-x86_64-unknown-linux-musl.tar.gz \
       | tar -xz --strip-components=1 -C /usr/local/bin wasm-pack-v0.13.1-x86_64-unknown-linux-musl/wasm-pack
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile
RUN --mount=type=cache,target=/usr/local/cargo/registry,sharing=shared \
    --mount=type=cache,target=/app/target,id=macro-k8s-wasm-target,sharing=locked \
    cd apps/web && bun run dev:prepare
RUN cd apps/web \
    && MODE=development NODE_ENV=production VITE_LOCAL_SERVERS=ALL \
       VITE_LOCAL_BACKEND_ORIGIN=same-origin VITE_LOCAL_ONLY=true \
       VITE_AI_EDITING_WORKER_URL=/ai-editing VITE_LOCAL_STACK=true \
       bun run --bun build \
    && test -f dist/index.html

FROM caddy:2-alpine
COPY --from=web /app/apps/web/dist /srv/frontend
COPY --from=k8s images/proxy/Caddyfile /etc/caddy/Caddyfile
EXPOSE 8090
