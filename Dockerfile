# CustosHome as an image (#4). Build from the repository root: docker build -t custoshome .
# Run it with docker-compose.yml: one container; Docker only through its reading list of the mounted socket (#32).

FROM node:26-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY gateway/package.json gateway/
# npm may keep a dependency inside gateway/node_modules (another version than the root's); both folders go along.
RUN npm ci --workspace gateway --include-workspace-root=false --no-audit --no-fund \
  && mkdir -p gateway/node_modules
# The Workbench page, built once into gateway/web/dist; then only what runs on the server stays.
COPY gateway/src gateway/src
COPY gateway/web gateway/web
RUN npm run build --workspace gateway \
  && npm prune --omit=dev --workspace gateway --include-workspace-root=false --no-audit --no-fund

FROM node:26-alpine
LABEL org.opencontainers.image.title="CustosHome" \
      org.opencontainers.image.description="One secured MCP gateway between your AI assistant and all systems of your home" \
      org.opencontainers.image.source="https://github.com/motom001/custoshome" \
      org.opencontainers.image.licenses="Apache-2.0"
# The build the Workbench names (#50): the shared image workflow of basis-app passes these; empty for an own build.
ARG APP_VERSION=""
ARG APP_COMMIT=""
ENV CUSTOSHOME_VERSION=$APP_VERSION CUSTOSHOME_COMMIT=$APP_COMMIT
ENV NODE_ENV=production CUSTOSHOME_PORT=3000 CUSTOSHOME_DATA_DIR=/data NODE_NO_WARNINGS=1
# Alpine packages fresh at every build, and no npm, Yarn or Corepack: CustosHome runs only node, and the package
# managers of the base image bring their own dependencies (tar, glob, minimatch) with known holes into the image.
# Before the component list below, so it names what the image really holds.
RUN apk upgrade --no-cache \
  && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-* \
     /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
WORKDIR /app
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/gateway/node_modules gateway/node_modules
COPY package.json ./
COPY gateway/package.json gateway/
COPY gateway/src gateway/src
COPY --from=build /app/gateway/web/dist gateway/web/dist
COPY .github/license-bundled.json ./
# The component list of this image for "Components and licences" in the Workbench: what it really holds (npm packages
# of the gateway, code bundled inside them, Node.js, Alpine packages), made by basis-components of @basis-app/workbench.
RUN cli=node_modules/@basis-app/workbench/dist/versions/components-cli.js \
  && if [ -f "gateway/$cli" ]; then cli="gateway/$cli"; fi \
  && node "$cli" \
      --app /app/gateway --root /app --bundled license-bundled.json --apk \
      --name CustosHome --version "$APP_VERSION" --out /app/components.csv \
  && rm license-bundled.json
RUN rm -f gateway/src/*.test.ts gateway/src/storage/*.test.ts gateway/src/storage/*.test-support.ts && mkdir -p /data && chown node:node /data
VOLUME /data
EXPOSE 3000
WORKDIR /app/gateway
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD ["sh", "-c", "wget -q -O /dev/null http://127.0.0.1:3000/signin || exit 1"]
# Starts as root only to give "node" the group of the Docker socket, then drops root before CustosHome runs (#37).
CMD ["node", "src/launch.ts"]
