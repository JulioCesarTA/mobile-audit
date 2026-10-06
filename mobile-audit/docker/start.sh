#!/usr/bin/env bash
# Arranca PostgreSQL, aplica migraciones/seed, levanta backend y frontend.
set -euo pipefail

echo "==> [1/5] Preparando PostgreSQL en $PGDATA"
mkdir -p "$PGDATA"
chown -R postgres:postgres "$(dirname "$PGDATA")"
chmod 700 "$PGDATA"

if [ ! -s "$PGDATA/PG_VERSION" ]; then
  echo "    Inicializando cluster nuevo..."
  gosu postgres initdb -D "$PGDATA" --username=postgres --auth-local=trust --auth-host=md5 >/dev/null
fi

echo "==> [2/5] Iniciando PostgreSQL (solo 127.0.0.1)"
gosu postgres pg_ctl -D "$PGDATA" -o "-c listen_addresses=127.0.0.1 -p 5432" -w -t 60 start

# Crear usuario y base si no existen (idempotente)
gosu postgres psql -v ON_ERROR_STOP=1 -tA <<SQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${DB_USER}') THEN
    CREATE ROLE "${DB_USER}" LOGIN PASSWORD '${DB_PASSWORD}';
  ELSE
    ALTER ROLE "${DB_USER}" WITH LOGIN PASSWORD '${DB_PASSWORD}';
  END IF;
END
\$\$;
SQL
if ! gosu postgres psql -tA -c "SELECT 1 FROM pg_database WHERE datname='${DB_NAME}'" | grep -q 1; then
  gosu postgres createdb -O "$DB_USER" "$DB_NAME"
fi

export DATABASE_URL="postgresql://${DB_USER}:${DB_PASSWORD}@127.0.0.1:5432/${DB_NAME}"

echo "==> [3/5] Migraciones Prisma"
cd /app/backend
node node_modules/prisma/build/index.js migrate deploy

if [ "${RUN_SEED}" = "true" ]; then
  echo "    Ejecutando seed..."
  node prisma/seed.js || echo "    (seed fallo, se continua)"
fi

PUBLIC_PORT="${PORT:-3000}"

echo "==> [4/5] Backend NestJS en 127.0.0.1:${BACKEND_PORT}"
PORT="$BACKEND_PORT" node dist/main.js &
BACK_PID=$!

echo "==> [5/5] Frontend Next.js en 0.0.0.0:${PUBLIC_PORT}"
cd /app/frontend
PORT="$PUBLIC_PORT" HOSTNAME=0.0.0.0 node server.js &
FRONT_PID=$!

shutdown() {
  echo "==> Deteniendo servicios..."
  kill -TERM "$FRONT_PID" "$BACK_PID" 2>/dev/null || true
  wait "$FRONT_PID" "$BACK_PID" 2>/dev/null || true
  gosu postgres pg_ctl -D "$PGDATA" -m fast -w stop || true
  exit 0
}
trap shutdown SIGTERM SIGINT

# Si cualquiera de los dos procesos muere, se apaga todo (Railway lo reinicia)
set +e
wait -n "$BACK_PID" "$FRONT_PID"
echo "!! Un proceso termino inesperadamente"
shutdown
