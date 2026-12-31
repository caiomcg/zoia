# The web client (ADR 0061, 0062), built in a clean stage from its lockfile with
# no install scripts. Only desktop/src comes in beside it: the web client
# bundles the shared renderer from there, and needs none of the desktop's
# dependencies.
FROM node:25-alpine AS web
WORKDIR /build
COPY web/package.json web/package-lock.json ./web/
RUN cd web && npm ci --ignore-scripts
COPY desktop/src ./desktop/src
COPY web ./web
RUN cd web && npm run build

FROM node:25-alpine

WORKDIR /app

# Install production dependencies first so the layer caches across code changes.
COPY package.json package-lock.json ./
# --ignore-scripts because the "prepare" script installs husky, a devDependency
# that --omit=dev excludes; without it the build dies on "command sh -c husky".
# Skipping lifecycle scripts in a production image is good practice regardless:
# it removes a supply-chain foothold, and nothing here needs a postinstall.
RUN npm ci --omit=dev --ignore-scripts

COPY server ./server
COPY scripts ./scripts
COPY --from=web /build/web/dist ./server/web


# The key store is bind-mounted at runtime; create it so the unprivileged user
# owns the mount point.
RUN mkdir -p /app/server/data && chown -R node:node /app

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/src/index.js"]
