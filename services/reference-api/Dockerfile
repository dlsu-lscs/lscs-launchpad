# Zero-dependency non-root reference pilot API for LSCS Launchpad Golden Path verification.
# Base digest matches Launchpad API/Web (node:24-slim).
FROM node:24-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202

ARG BUILD_REVISION
ARG SERVICE_ID=reference-api-dev
ARG BUILD_TIME=unknown

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=8080
ENV APP_ENV=development

WORKDIR /app

# Drop unused package managers (eliminates bundled npm/tar CVEs).
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx /usr/local/lib/node_modules/corepack /usr/local/bin/corepack

# Fail closed if BUILD_REVISION is not a full 40-character lowercase Git commit SHA.
RUN node -e "const r=process.argv[1]||'';if(!/^[0-9a-f]{40}$/.test(r)){console.error('BUILD_REVISION must be a 40-char lowercase hex commit SHA');process.exit(1);}require('node:fs').writeFileSync('/app/build-info.json',JSON.stringify({service:process.argv[2],revision:r,builtAt:process.argv[3]})+'\n');" "${BUILD_REVISION}" "${SERVICE_ID}" "${BUILD_TIME}" && \
    chmod 0444 /app/build-info.json

COPY --chown=root:root server.mjs ./server.mjs
RUN chmod 0444 /app/server.mjs

USER node
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]

CMD ["node", "server.mjs"]
