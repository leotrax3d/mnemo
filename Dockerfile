# Mnemo for home servers. Build: docker build -t mnemo .   Run: see compose.yaml.
#
# AI backends: Ollama (another container or host) and API keys work out of the box.
# Claude Code / Codex must be installed AND logged in inside this container: the compose file
# shows how to keep their login in a volume (`docker compose exec mnemo claude` once).

FROM node:22-bookworm-slim AS build
WORKDIR /src
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile \
 && pnpm release:build

FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    MNEMO_HOST=0.0.0.0 \
    MNEMO_PROXY_BACKEND=container \
    MNEMO_PORT=4321 \
    MNEMO_DATA_DIR=/data
COPY --from=build /src/release/mnemo-app-*.tgz /tmp/
RUN npm install -g /tmp/mnemo-app-*.tgz \
 && rm /tmp/mnemo-app-*.tgz \
 && mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 4321
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:4321/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["mnemo", "--proxy-backend"]
