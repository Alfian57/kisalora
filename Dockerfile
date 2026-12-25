FROM oven/bun:1.4.5 AS bun

FROM node:24-bookworm-slim AS dependencies
WORKDIR /app
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

FROM dependencies AS build
ENV NEXT_TELEMETRY_DISABLED=1 KISALORA_STANDALONE=1
COPY . .
RUN bun run build

FROM dependencies AS database
ENV NODE_ENV=production
COPY tsconfig.json ./
COPY db ./db
COPY lib/config.ts ./lib/config.ts
COPY modules/plans/catalog.ts ./modules/plans/catalog.ts
COPY modules/universe/creative-config.ts ./modules/universe/creative-config.ts
COPY modules/world/contracts.ts ./modules/world/contracts.ts
USER node
CMD ["bun", "run", "db:migrate"]

FROM dependencies AS worker
COPY . .
RUN bun run worker:build
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core fonts-dejavu-extra \
  && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
USER node
CMD ["node", "build/worker/index.mjs"]

FROM node:24-bookworm-slim AS web
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/*
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
USER node
EXPOSE 3000
CMD ["node", "server.js"]
