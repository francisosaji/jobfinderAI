# syntax=docker/dockerfile:1
# Jobfinda AI — multi-stage build.
# Stage 1 builds the client if present (client/ with package.json);
# stage 2 runs the Node server only. SQLite data lives in /app/server/data
# (mount a volume there — see docker-compose.yml).
FROM node:24-alpine AS client-build
WORKDIR /app
COPY client ./client
# If there is no client source in the build context, skip the build.
RUN if [ -f client/package.json ]; then cd client && npm ci && npm run build; else echo "no client source — API-only image"; mkdir -p client/dist; fi

FROM node:24-bookworm-slim AS server
WORKDIR /app
ENV NODE_ENV=production
# The commit SHA of the code in this image. The image has no .git
# checkout (see .dockerignore), so `git rev-parse` cannot work inside
# it — the builder must pass --build-arg GIT_COMMIT=<sha> (the deploy
# receiver does; docker-compose.yml forwards ${GIT_COMMIT}). Without
# it, /api/version reports commit null.
ARG GIT_COMMIT
COPY server/package.json server/package-lock.json* ./server/
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN cd server && (npm ci --omit=dev || npm install --omit=dev) && \
    npx playwright install --with-deps chromium && \
    apt-get install -y --no-install-recommends wget && rm -rf /var/lib/apt/lists/*
COPY server ./server
RUN if [ -n "$GIT_COMMIT" ]; then printf '{"commit":"%s"}' "$GIT_COMMIT" > /app/server/build-info.json; fi
COPY --from=client-build /app/client/dist ./client/dist
EXPOSE 3000
VOLUME ["/app/server/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "server/src/index.js"]
