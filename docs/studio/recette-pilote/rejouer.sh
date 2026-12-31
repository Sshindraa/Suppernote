#!/usr/bin/env bash
# Rejoue la recette : Postgres et Redis neufs sur des ports libres, effacés à la fin.
# Aucun .env lu, aucune connexion hors de cette machine. Usage : rejouer.sh [chaine|concurrence|departs|essai|reprise|rapport|rythme|fermeture]
# CHARGE=1 rejouer.sh charge : mesures de 100 à 10 000 destinataires (plusieurs minutes).
set -euo pipefail
cd "$(dirname "$0")/../../.."

for dossier in /opt/homebrew/opt/postgresql@16/bin /usr/local/opt/postgresql@16/bin /usr/lib/postgresql/16/bin; do
  if [ -x "$dossier/initdb" ]; then PATH="$dossier:$PATH"; fi
done
for outil in initdb pg_ctl psql redis-server redis-cli pnpm node; do
  command -v "$outil" >/dev/null || { echo "Outil absent : $outil" >&2; exit 1; }
done

atelier="$(mktemp -d "${TMPDIR:-/tmp}/recette-pilote.XXXXXX")"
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

# Sans langue fixe, Postgres refuse de démarrer sur certains Mac.
export LC_ALL=C
initdb -D "$atelier/pg" -U recette -A trust -E UTF8 --no-sync >/dev/null
pg_ctl -D "$atelier/pg" -l "$atelier/pg.log" -w \
  -o "-p $port_pg -c listen_addresses=127.0.0.1 -c unix_socket_directories='' -c fsync=off ${CHARGE:+-c shared_preload_libraries=pg_stat_statements}" start >/dev/null ||
  { cat "$atelier/pg.log" >&2; exit 1; }
redis-server --port "$port_redis" --bind 127.0.0.1 --save '' --appendonly no \
  --daemonize yes --dir "$atelier" >/dev/null

base="postgresql://recette@127.0.0.1:$port_pg/recette_pilote_modele"
psql -qX "postgresql://recette@127.0.0.1:$port_pg/postgres" -c 'CREATE DATABASE recette_pilote_modele'
propre() { env -i PATH="$PATH" HOME="$HOME" TMPDIR="${TMPDIR:-/tmp}" "$@"; }
propre DATABASE_URL="$base" DATABASE_DIRECT_URL="$base" \
  pnpm --filter @suppernote/database exec prisma migrate deploy | tail -n 1

propre RECETTE_DATABASE_URL="$base" RECETTE_REDIS_URL="redis://127.0.0.1:$port_redis" CHARGE="${CHARGE:-}" \
  pnpm --filter @suppernote/api exec vitest run \
  --config ../../docs/studio/recette-pilote/vitest.config.mjs "$@"
pnpm exec prettier --write --log-level warn docs/studio/recette-pilote/comptes
echo "Comptes attendus et observés : docs/studio/recette-pilote/comptes/"
