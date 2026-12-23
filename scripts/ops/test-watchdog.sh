#!/usr/bin/env bash
# Heartbeat du watchdog : disque en avertissement ou critique, et sauvegarde offsite en cours.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/bin" "$TMP/backups"
touch "$TMP/backups/sokar-test.dump"

# Doubles : aucun appel réseau ni Docker, le taux disque vient de FAKE_DISK.
cat > "$TMP/bin/curl" <<'STUB'
#!/usr/bin/env bash
case "$*" in *hc.invalid*) echo ping >> "$PING_LOG" ;; esac
STUB
printf '#!/usr/bin/env bash\nexit 0\n' > "$TMP/bin/docker"
cat > "$TMP/bin/df" <<'STUB'
#!/usr/bin/env bash
printf 'Filesystem 1K-blocks Used Available Capacity Mounted\nx 100 1 1 %s%% /\n' "$FAKE_DISK"
STUB
chmod +x "$TMP"/bin/*

ago() { date -u -d "-$1 hours" '+%Y-%m-%dT%H:%M:%SZ' 2>/dev/null || date -u -v "-${1}H" '+%Y-%m-%dT%H:%M:%SZ'; }

run() { # <disque %> <âge en heures de la dernière réussite offsite>
  rm -rf "$TMP/state" "$TMP/ping.log"
  printf '[%s] ✅ Backup offsite sokar terminé — bucket: 1GB\n[%s] → Dump PostgreSQL\n' \
    "$(ago "$2")" "$(ago 0)" > "$TMP/r2.log"
  OUT="$(PATH="$TMP/bin:$PATH" FAKE_DISK="$1" PING_LOG="$TMP/ping.log" \
    WATCHDOG_ENV_FILE=/dev/null WATCHDOG_STATE_DIR="$TMP/state" BACKUP_DIR="$TMP/backups" \
    OFFSITE_BACKUP_LOG="$TMP/r2.log" HEALTHCHECKS_PING_URL=https://hc.invalid/x \
    ALERT_WEBHOOK='' ALERT_CMD='' MEM_CRIT_PCT=101 \
    bash "$ROOT/scripts/ops/suppernote-watchdog.sh" 2>&1)"
}

run 50 24 # sauvegarde en cours : la réussite de la veille suffit
test -f "$TMP/ping.log"
! grep -q 'offsite-backup KO' <<<"$OUT"

run 85 1 # avertissement disque : alerte, mais heartbeat maintenu
grep -q 'disk KO — alerte envoyée' <<<"$OUT"
test -f "$TMP/ping.log"

run 92 1 # critique : plus de heartbeat
grep -q 'disk KO' <<<"$OUT"
test ! -f "$TMP/ping.log"

run 50 30 # aucune réussite depuis plus de 26 h
grep -q 'offsite-backup KO' <<<"$OUT"
test ! -f "$TMP/ping.log"

echo "suppernote-watchdog heartbeat : OK"
