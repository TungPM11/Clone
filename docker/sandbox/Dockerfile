# HPT build sandbox: an ephemeral, network-less `vite build` job.
# Dependencies are installed here, at image build time (with network). At
# runtime the container runs with --network none: HPT copies the model's
# files into /app (src/, public/) with `docker cp`, the default command
# builds them, and HPT copies /app/dist back out and serves it itself.
FROM node:22-alpine

ENV NODE_ENV=development \
    NPM_CONFIG_UPDATE_NOTIFIER=false \
    NPM_CONFIG_FUND=false \
    NPM_CONFIG_AUDIT=false

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts && npm cache clean --force

COPY index.html vite.config.ts hpt-loc.mjs tsconfig.json ./
COPY src ./src

# Template files and node_modules stay root-owned (read-only for the build).
# The build user may only write the output directory (and /tmp).
RUN mkdir -p public dist \
    && chown node:node dist

USER node

# Offline build. No tsc: type errors must not fail the build (the bundler strips
# types). The native config loader (Node type stripping) writes no temp
# file next to the read-only config, unlike the default bundle loader.
CMD ["node", "node_modules/vite/bin/vite.js", "build", "--configLoader", "native"]
