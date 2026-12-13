# syntax=docker/dockerfile:1
# Build from the repository root so db/schema.sql is included in the build context:
#   docker build -f node/Dockerfile -t tingting:latest .

FROM node:24-alpine

LABEL org.opencontainers.image.title="TingTing (Node.js)" \
      org.opencontainers.image.description="Personal bank transaction manager powered by raw webhook ingestion, SQLite storage, and a lightweight DaisyUI WebUI."

WORKDIR /app/node

# Preserve ../../db/schema.sql and ../../shared/*.js relative to /app/node/src/
COPY --chown=node:node db/schema.sql /app/db/schema.sql
COPY --chown=node:node shared /app/shared
COPY --chown=node:node node/package.json /app/node/package.json
COPY --chown=node:node node/src /app/node/src
COPY --chown=node:node node/public /app/node/public

RUN mkdir -p /data && chown node:node /data

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    DB_PATH=/data/tingting.sqlite

EXPOSE 3000
VOLUME ["/data"]

USER node

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "--no-warnings=ExperimentalWarning", "src/server.js"]
