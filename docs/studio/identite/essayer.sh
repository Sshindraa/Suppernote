#!/usr/bin/env bash
# Identité d'une maison : l'application réelle sur un Postgres et un Redis jetables, effacés à l'arrêt
# (Ctrl-C). Aucune clé de fournisseur, envois simulés. Ports distincts de l'atelier (4998 et 3112).
set -euo pipefail
cd "$(dirname "$0")/../../.."

for dossier in /opt/homebrew/opt/postgresql@16/bin /usr/local/opt/postgresql@16/bin /usr/lib/postgresql/16/bin; do
  if [ -x "$dossier/initdb" ]; then PATH="$dossier:$PATH"; fi
done
atelier="$(mktemp -d "${TMPDIR:-/tmp}/identite.XXXXXX")"
port_libre() {
  node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'
}
port_pg="$(port_libre)"
port_redis="$(port_libre)"
nettoyer() {
  [ -n "${next_pid:-}" ] && pkill -P "$next_pid" 2>/dev/null || true
  pkill -f 'next dev -p 3112' 2>/dev/null || true
  redis-cli -p "$port_redis" shutdown nosave >/dev/null 2>&1 || true
  pg_ctl -D "$atelier/pg" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$atelier"
}
trap nettoyer EXIT

export LC_ALL=C
initdb -D "$atelier/pg" -U recette -A trust -E UTF8 --no-sync >/dev/null
pg_ctl -D "$atelier/pg" -l "$atelier/pg.log" -w \
  -o "-p $port_pg -c listen_addresses=127.0.0.1 -c unix_socket_directories='' -c fsync=off" start >/dev/null ||
  { cat "$atelier/pg.log" >&2; exit 1; }
redis-server --port "$port_redis" --bind 127.0.0.1 --save '' --appendonly no \
  --daemonize yes --dir "$atelier" >/dev/null

base="postgresql://recette@127.0.0.1:$port_pg/recette_pilote_modele"
psql -qX "postgresql://recette@127.0.0.1:$port_pg/postgres" -c 'CREATE DATABASE recette_pilote_modele'
propre() { env -i PATH="$PATH" HOME="$HOME" TMPDIR="${TMPDIR:-/tmp}" "$@"; }
propre DATABASE_URL="$base" DATABASE_DIRECT_URL="$base" \
  pnpm --filter @suppernote/database exec prisma migrate deploy | tail -n 1
pnpm --filter @suppernote/shared build >/dev/null
(cd apps/dashboard && exec env CI=1 API_URL=http://127.0.0.1:4998 \
  NEXT_PUBLIC_DEMO_RESTAURANT_ID=atelier-demo NEXT_PUBLIC_DEMO_STAGING=true \
  pnpm exec next dev -p 3112 >"$atelier/next.log" 2>&1) &
next_pid=$!
echo "Ouvrez : http://localhost:3112/dashboard/marketing/announce"
propre RECETTE_DATABASE_URL="$base" RECETTE_REDIS_URL="redis://127.0.0.1:$port_redis" \
  pnpm --filter @suppernote/api exec vitest run --config ../../docs/studio/identite/vitest.config.mjs demo.test
