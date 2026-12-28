# Multi-stage non-root container matching LSCS Backend v2.1.0 & CQA/DevSecOps v2.1.0.
# Base digest verified 2026-12-28 via: docker buildx imagetools inspect node:24-slim
FROM node:24-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY apps/api/package.json apps/api/package.json
RUN npm ci --omit=dev --ignore-scripts && \
    node -e "const fs=require('fs'),p=require('path'),lock=require('./package-lock.json');let n=0;for(const [k,v] of Object.entries(lock.packages)){if(k.startsWith('node_modules/')&&v.devOptional===true){fs.rmSync(p.join('/app',k),{recursive:true,force:true});n++;}}console.log('PRUNED_DEV_OPTIONAL='+n);" && \
    rm -rf /app/node_modules/.bin

FROM node:24-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS runner
ENV NODE_ENV=production
WORKDIR /app
# Drop unused package managers from the runtime image (eliminates bundled npm/tar CVEs).
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx /usr/local/lib/node_modules/corepack /usr/local/bin/corepack
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY packages/shared/package.json ./packages/shared/package.json
COPY packages/shared/src ./packages/shared/src
COPY apps/api/package.json ./apps/api/package.json
COPY apps/api/src ./apps/api/src
COPY apps/api/drizzle ./apps/api/drizzle

USER node
EXPOSE 4100

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||4100)+'/api/v1/health/live').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]

# Run "node apps/api/src/db/migrate.ts" as a separate release step before starting.
CMD ["node", "apps/api/src/server.ts"]
