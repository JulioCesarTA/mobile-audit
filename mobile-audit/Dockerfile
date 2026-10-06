# =============================================================================
# Mobile Audit - imagen "todo en uno" (PostgreSQL + Backend NestJS + Frontend Next.js)
# Pensada para Railway / Docker Hub: un solo contenedor, un solo puerto publico ($PORT).
#   - Frontend Next.js escucha en $PORT (Railway lo inyecta, default 3000)
#   - Backend NestJS escucha SOLO internamente en 127.0.0.1:3001
#   - El frontend redirige /api/*  ->  backend (rewrites en next.config.js)
#   - PostgreSQL 16 escucha SOLO internamente en 127.0.0.1:5432
# =============================================================================

# ---------- 1) Build del backend ----------
FROM node:22-bookworm-slim AS backend-build
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci
COPY backend/ ./
RUN npx prisma generate && npm run build \
    && npm prune --omit=dev \
    && npx prisma generate

# ---------- 2) Build del frontend ----------
FROM node:22-bookworm-slim AS frontend-build
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
# El navegador llamara a /api/... (mismo dominio) y Next lo reenvia al backend interno
ENV NEXT_PUBLIC_API_BASE=/api \
    BACKEND_INTERNAL_URL=http://127.0.0.1:3001 \
    NEXT_OUTPUT_STANDALONE=1 \
    NEXT_TELEMETRY_DISABLED=1
RUN npm run build

# ---------- 3) Imagen final: Postgres + Node ----------
FROM postgres:16-bookworm

# Node runtime (solo el binario, copiado de la imagen oficial)
COPY --from=node:22-bookworm-slim /usr/local/bin/node /usr/local/bin/node

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    BACKEND_PORT=3001 \
    PGDATA=/var/lib/postgresql/data/pgdata \
    DB_NAME=mobile_audit \
    DB_USER=mobile_audit \
    DB_PASSWORD=mobile_audit_dev \
    JWT_SECRET=change_me_in_railway \
    RUN_SEED=true

# Backend
WORKDIR /app/backend
COPY --from=backend-build /app/backend/node_modules ./node_modules
COPY --from=backend-build /app/backend/dist ./dist
COPY --from=backend-build /app/backend/prisma ./prisma
COPY --from=backend-build /app/backend/package.json ./package.json
RUN mkdir -p uploads

# Frontend (salida standalone de Next)
WORKDIR /app/frontend
COPY --from=frontend-build /app/frontend/.next/standalone ./
COPY --from=frontend-build /app/frontend/.next/static ./.next/static

# Script de arranque (se limpian CRLF por si se edito en Windows)
COPY docker/start.sh /start.sh
RUN sed -i 's/\r$//' /start.sh && chmod +x /start.sh

WORKDIR /app
EXPOSE 3000
STOPSIGNAL SIGTERM
ENTRYPOINT ["/start.sh"]
