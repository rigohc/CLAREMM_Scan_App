FROM node:24.22.3-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530
WORKDIR /app
ENV NODE_ENV=production RASTRO_WORKER_HEALTH_FILE=/tmp/rastro-worker-health.json
COPY worker/package.json worker/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY scripts/rastro-job-worker.mjs ./rastro-job-worker.mjs
USER node
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=15s --timeout=4s --start-period=20s --retries=3 CMD ["node","/app/rastro-job-worker.mjs","--health"]
ENTRYPOINT ["node","/app/rastro-job-worker.mjs"]
