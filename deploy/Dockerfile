FROM node:22-alpine

WORKDIR /app
COPY scripts/local-sync-server.mjs ./local-sync-server.mjs

ENV RYZ_SYNC_HOST=0.0.0.0
ENV RYZ_SYNC_PORT=8787
ENV RYZ_SYNC_DATA_DIR=/data

RUN mkdir -p /data && chown -R node:node /data
USER node
EXPOSE 8787
CMD ["node", "local-sync-server.mjs"]
