# syntax=docker/dockerfile:1
# upstream docker/ai-editing-worker.Dockerfile expects the repo bind-mounted at
# /app with root node_modules installed; bake that in instead.
FROM oven/bun:1.3.5 AS bun
FROM node:22-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
ENV SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile
WORKDIR /app/services/ai_editing_service
RUN bun scripts/generate-sandbox.ts
EXPOSE 8933
CMD ["sh", "-c", "printf 'OPENAI_API_KEY=%s\\nANTHROPIC_API_KEY=%s\\nCEREBRAS_API_KEY=%s\\n' \"${OPENAI_API_KEY}\" \"${ANTHROPIC_API_KEY}\" \"${CEREBRAS_API_KEY}\" > .dev.vars && exec npx wrangler dev --env local --ip 0.0.0.0 --var SYNC_WS_BASE:ws://sync-service:8787"]
