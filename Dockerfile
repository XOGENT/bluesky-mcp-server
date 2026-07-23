# Bluesky MCP server — personal, single-user, runs as a local container.
FROM node:22-slim

ENV NODE_ENV=production
WORKDIR /app

# Install production dependencies first so this layer is cached across code
# changes. `tsx` is a runtime dependency (the app is executed as TypeScript).
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Application source and the static landing page.
COPY tsconfig.json ./
COPY src ./src
COPY public ./public

# Drop root — the `node` user ships with the base image.
USER node

EXPOSE 8888

# Lightweight health check using the built-in fetch (no curl in the slim image).
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://localhost:'+(process.env.PORT||8888)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["npx", "tsx", "src/index.ts"]
