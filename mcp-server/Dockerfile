FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY mcp-server/package.json ./mcp-server/package.json
RUN npm ci --workspace=mcp-server --ignore-scripts
COPY mcp-server/tsconfig.json ./mcp-server/tsconfig.json
COPY mcp-server/src ./mcp-server/src
RUN npm run build --workspace=mcp-server
RUN npm prune --workspace=mcp-server --omit=dev --ignore-scripts

FROM node:24-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/mcp-server/package.json ./mcp-server/package.json
COPY --from=build /app/mcp-server/dist ./mcp-server/dist
USER node
CMD ["node", "mcp-server/dist/http-index.js"]
