#!/usr/bin/env bash
# Atelier Marketing : une semaine fictive sur un Postgres et un Redis jetables, effacés à l’arrêt (Ctrl-C).
# `essayer.sh tests` joue les vérifications, `essayer.sh mesures` chronomètre la lecture.
# Remise à zéro : relancer `essayer.sh`, l’atelier précédent s’arrête de lui-même.
set -euo pipefail
cd "$(dirname "$0")/../../.."
if [ -z "${1:-}" ] && pkill -f 'atelier/vitest.config.mjs semaine.test'; then
  for _ in $(seq 30); do
    lsof -ti tcp:4999 -ti tcp:3111 -sTCP:LISTEN >/dev/null || break
    sleep 1
  done
fi

for dossier in /opt/homebrew/opt/postgresql@16/bin /usr/local/opt/postgresql@16/bin /usr/lib/postgresql/16/bin; do
  if [ -x "$dossier/initdb" ]; then PATH="$dossier:$PATH"; fi
done
atelier="$(mktemp -d "${TMPDIR:-/tmp}/atelier.XXXXXX")"
port_libre() {
  node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'
}
port_pg="$(port_libre)"
port_redis="$(port_libre)"
nettoyer() {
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
banc() {
  propre RECETTE_DATABASE_URL="$base" RECETTE_REDIS_URL="redis://127.0.0.1:$port_redis" \
    MARKETING_STUDIO_RESTAURANT_IDS=atelier-demo \
    pnpm --filter @suppernote/api exec vitest run --config ../../docs/studio/atelier/vitest.config.mjs "$1"
}
if [ "${1:-}" = tests ]; then
  banc corrections.test
  exit
fi
if [ "${1:-}" = mesures ]; then
  banc mesures.test
  exit
fi
ip="$(ipconfig getifaddr en0 2>/dev/null || echo localhost)"
(cd apps/dashboard && exec env CI=1 API_URL=http://127.0.0.1:4999 ATELIER_HOTE="$ip" \
  NEXT_PUBLIC_DEMO_RESTAURANT_ID=atelier-demo NEXT_PUBLIC_DEMO_STAGING=true \
  pnpm exec next dev -p 3111 >"$atelier/next.log" 2>&1) &
trap 'pkill -f "next dev -p 3111" 2>/dev/null || true; nettoyer' EXIT
echo "Ordinateur : http://localhost:3111/dashboard/marketing"
echo "Téléphone (même Wi-Fi) : http://$ip:3111/dashboard/marketing"
banc semaine.test
