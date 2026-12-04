FROM mcr.microsoft.com/playwright:v1.61.0-jammy

ARG VERSION=dev
ARG VCS_REF=unknown
ARG BUILD_DATE=unknown

LABEL org.opencontainers.image.title="WrightTest Backend" \
      org.opencontainers.image.description="Backend API, scheduler, BullMQ worker, and Playwright runner for WrightTest." \
      org.opencontainers.image.url="https://wrighttest.com" \
      org.opencontainers.image.source="https://github.com/AlexFilippov-it/wrighttest" \
      org.opencontainers.image.documentation="https://github.com/AlexFilippov-it/wrighttest#readme" \
      org.opencontainers.image.licenses="WrightTest Source-Available License v1.0" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${VCS_REF}" \
      org.opencontainers.image.created="${BUILD_DATE}"

WORKDIR /app

COPY package.json package-lock.json ./
COPY backend/package.json ./backend/package.json
COPY shared/ ./shared/

RUN npm ci --workspace=backend --ignore-scripts

COPY backend/ ./backend/
COPY .env.example .env

ENV DATABASE_URL=postgresql://postgres:postgres@localhost:5432/playwright_testing
# Reuse the browsers shipped with the matching Playwright image.
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

RUN cd backend && npx prisma generate
# Keep dist/src stable and resolve the shared JSON imports relative to compiled files.
RUN cd backend && npx tsc -p tsconfig.json --rootDir . && ln -s ../shared shared && test -f dist/src/index.js
RUN cd backend && node -e "const { chromium, webkit } = require('playwright'); const fs = require('node:fs'); for (const browser of [chromium, webkit]) fs.accessSync(browser.executablePath(), fs.constants.X_OK); require('./dist/src/utils/devices'); require('./dist/src/services/request-headers')"

EXPOSE 3000

CMD ["sh", "-c", "cd backend && npx prisma migrate deploy && npx prisma db seed && exec node dist/src/index.js"]
