# syntax=docker/dockerfile:1
# Caddy single-origin proxy + the static web bundle, built the way
# `cargo x stack up` builds its headless frontend (frontend::build_static).
# Build through selfhost/k8s/images/build.sh to supply the manifest context.
ARG TOOLCHAIN=tools
FROM oven/bun:1.3.5 AS bun

FROM rust:1.94.0-trixie AS tools
RUN apt-get update && apt-get install -y --no-install-recommends binaryen clang git \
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
# Like upstream's nix shell: a wasm-pack that supports custom `--profile`
# (>= 0.14), and wasm-bindgen-cli matching Cargo.lock so wasm-pack doesn't
# download its own. Bump WASM_BINDGEN_VERSION when Cargo.lock's wasm-bindgen moves.
ARG WASM_PACK_VERSION=0.15.1
ARG WASM_PACK_SHA256=410101009739b9d01c7d5affaaad6e9c9a24b4cba6791a4805db8e89b9bf7af2
ARG WASM_BINDGEN_VERSION=0.2.126
ARG WASM_BINDGEN_SHA256=064948d58e2d6c0a745216477a639ba696216d6309aaa902939d1b865b1d869d
RUN rustup target add wasm32-unknown-unknown \
    && curl -fsSL -o /tmp/wasm-pack.tgz https://github.com/wasm-bindgen/wasm-pack/releases/download/v${WASM_PACK_VERSION}/wasm-pack-v${WASM_PACK_VERSION}-x86_64-unknown-linux-musl.tar.gz \
    && echo "${WASM_PACK_SHA256}  /tmp/wasm-pack.tgz" | sha256sum -c - \
    && tar -xzf /tmp/wasm-pack.tgz --strip-components=1 -C /usr/local/bin wasm-pack-v${WASM_PACK_VERSION}-x86_64-unknown-linux-musl/wasm-pack \
    && curl -fsSL -o /tmp/wasm-bindgen.tgz https://github.com/wasm-bindgen/wasm-bindgen/releases/download/${WASM_BINDGEN_VERSION}/wasm-bindgen-${WASM_BINDGEN_VERSION}-x86_64-unknown-linux-musl.tar.gz \
    && echo "${WASM_BINDGEN_SHA256}  /tmp/wasm-bindgen.tgz" | sha256sum -c - \
    && tar -xzf /tmp/wasm-bindgen.tgz --strip-components=1 -C /usr/local/bin \
       wasm-bindgen-${WASM_BINDGEN_VERSION}-x86_64-unknown-linux-musl/wasm-bindgen \
       wasm-bindgen-${WASM_BINDGEN_VERSION}-x86_64-unknown-linux-musl/wasm-bindgen-test-runner \
    && rm /tmp/wasm-pack.tgz /tmp/wasm-bindgen.tgz \
    && wasm-pack --version && wasm-bindgen --version
# End toolchain
FROM ${TOOLCHAIN} AS web
WORKDIR /app
COPY --from=manifests . .
RUN bun install --frozen-lockfile
COPY . .
# wasm-cache-key.ts hashes the working files listed by git, not commit history.
# Index only build inputs in the filtered context, without storing file blobs.
RUN --mount=type=cache,target=/usr/local/cargo/registry,sharing=shared \
    --mount=type=cache,target=/app/target,id=macro-k8s-wasm-target,sharing=locked \
    --mount=type=cache,target=/compiler,id=macro-proxy-v1,sharing=locked \
    git init -q && git add -N -- crates services rust-toolchain.toml flake.lock flake.nix nix .cargo static_assets \
    && (cd apps/web && WASM_PKG_CACHE_DIR=/compiler bun run dev:prepare) \
    && rm -rf .git
RUN cd apps/web \
    && MODE=development NODE_ENV=production VITE_LOCAL_SERVERS=ALL \
       VITE_LOCAL_BACKEND_ORIGIN=same-origin VITE_LOCAL_ONLY=true \
       VITE_AI_EDITING_WORKER_URL=/ai-editing VITE_LOCAL_STACK=true \
       VITE_ENABLE_GOVLOVE=true \
       bun run --bun build \
    && test -f dist/index.html

FROM caddy:2-alpine
COPY --from=web /app/apps/web/dist /srv/frontend
COPY --from=k8s images/proxy/Caddyfile /etc/caddy/Caddyfile
EXPOSE 8090
