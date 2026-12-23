#!/usr/bin/env bash
# Vérifications techniques indépendantes QA — Pilotage V2 (t_8e6ef88a)
# Écrit uniquement sous docs/design/reviews/pilotage-v2/preuves/qa/ et un distDir isolé.
set -u
cd /Users/hamza/Projects/Suppernote
OUTDIR="docs/design/reviews/pilotage-v2/preuves/qa"
mkdir -p "$OUTDIR"
LOG="$OUTDIR/01-verifications.txt"
: > "$LOG"
run_step() {
  local name="$1"; shift
  echo "" >> "$LOG"
  echo "==================== $name ====================" >> "$LOG"
  echo "\$ $*" >> "$LOG"
  local start
  start=$(date +%s)
  "$@" >> "$LOG" 2>&1
  local code=$?
  local end
  end=$(date +%s)
  echo "" >> "$LOG"
  echo "EXIT:$code DURÉE:$((end-start))s" >> "$LOG"
  echo "[$name] exit=$code durée=$((end-start))s"
}

export CI=1
export PLAYWRIGHT_BROWSERS_PATH="/Users/hamza/.hermes/profiles/suppernote-qa/cache/scratch/pw-browsers"

# 1. Typecheck dashboard + API
run_step "TYPECHECK DASHBOARD" pnpm --filter @suppernote/dashboard typecheck
run_step "TYPECHECK API" pnpm --filter @suppernote/api typecheck

# 2. ESLint ciblé puis dashboard complet
run_step "ESLINT CIBLÉ PILOTAGE" pnpm --filter @suppernote/dashboard exec eslint src/app/dashboard/page.tsx src/app/dashboard/page.test.tsx src/app/dashboard/_pilotage e2e/dashboard.spec.ts e2e/dashboard-viewport.spec.ts e2e/support/pilotage-fixtures.ts
run_step "ESLINT DASHBOARD COMPLET" pnpm --filter @suppernote/dashboard exec eslint src

# 3. Lint CSS
run_step "LINT CSS" pnpm lint:css

# 4. Vitest ciblé Pilotage (tous les tests _pilotage + page + journeys)
run_step "VITEST CIBLÉ PILOTAGE" pnpm --filter @suppernote/dashboard exec vitest run src/app/dashboard/_pilotage/__tests__ src/app/dashboard/page.test.tsx src/app/dashboard/__tests__/DashboardJourneys.test.tsx

# 5. Suite dashboard complète
run_step "VITEST DASHBOARD COMPLET" pnpm --filter @suppernote/dashboard exec vitest run

# 6. Tests API ciblés modules touchés + P0 + ton
run_step "VITEST API CIBLÉ" pnpm --filter @suppernote/api exec vitest run src/modules/service-context/__tests__ src/modules/decisions/__tests__ src/modules/dashboard/__tests__ src/modules/reservations/__tests__/reservation-confirmation-conditions.test.ts src/modules/restaurants/__tests__/onboarding-tone.test.ts src/shared/timezone/__tests__/restaurant-day.test.ts

# 7. Build production isolé (guard exige NEXT_DIST_DIR ≠ .next avec NEXT_BUILD_ALLOW_DEV=1)
run_step "BUILD DASHBOARD ISOLÉ" env NEXT_BUILD_ALLOW_DEV=1 NEXT_DIST_DIR=.next-qa-build-qa pnpm --filter @suppernote/dashboard build

# 8. E2E dashboard (specs réécrites V2)
run_step "E2E DASHBOARD" pnpm --filter @suppernote/dashboard exec playwright test e2e/dashboard.spec.ts e2e/dashboard-viewport.spec.ts -g "Pilotage V2|synthèse du jour"

echo "" >> "$LOG"
echo "=== FIN $(date '+%Y-%m-%d %H:%M:%S %Z') ===" >> "$LOG"
echo "OK verifs-qa -> $LOG"
