# Build + chạy production. Postgres (DATABASE_URL) là bắt buộc; uploads persist qua volume ek-uploads.
FROM node:20-alpine AS deps
WORKDIR /app
RUN apk add --no-cache openssl
COPY package.json package-lock.json ./
# postinstall chạy `prisma generate` → cần schema trước khi npm ci
COPY prisma/schema.prisma ./prisma/schema.prisma
RUN npm ci

FROM node:20-alpine AS builder
WORKDIR /app
RUN apk add --no-cache openssl
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
# .env không vào image; code đòi DATABASE_URL lúc import nên build dùng URL giả (chỉ sống trong bước này, không kết nối).
RUN npx prisma generate && \
    DATABASE_URL="postgresql://build:build@127.0.0.1:1/build" AUTH_SECRET="build-only-not-a-real-secret-000000" npm run build

FROM node:20-alpine AS runner
WORKDIR /app
RUN apk add --no-cache openssl
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=127.0.0.1 PORT=3000
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/public ./public
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/scripts ./scripts
COPY --from=builder /app/package.json /app/next.config.ts /app/tsconfig.json ./
# Seed / migrate:all / tenant:create chạy bằng tsx và import từ src (alias @/ nằm trong tsconfig)
COPY --from=builder /app/src ./src
# Chạy non-root (Q56)
RUN addgroup -S app && adduser -S app -G app && chown -R app:app /app
USER app
EXPOSE 3000
# migrate deploy (schema public) rồi mới chạy app; schema tenant cần `npm run migrate:all` (DEPLOY.md §10)
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD sh -c 'wget -qO- "http://127.0.0.1:${PORT:-3000}/api/health" || exit 1'
CMD ["sh", "-c", "npx prisma migrate deploy && npm start"]
