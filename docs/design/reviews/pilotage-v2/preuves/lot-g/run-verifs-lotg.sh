#!/usr/bin/env bash
# Vérifications Lot G (Pilotage V2) — sorties réelles, sans commit.
set -u
cd /Users/hamza/Projects/Suppernote
OUT="docs/design/reviews/pilotage-v2/preuves/lot-g/verifications-lotg.txt"
: > "$OUT"

run_step() {
  local title="$1"; shift
  echo "=== $title ===" >> "$OUT"
  "$@" >> "$OUT" 2>&1
  local code=$?
  echo "EXIT:$code" >> "$OUT"
  echo "" >> "$OUT"
}

run_step "TYPECHECK DASHBOARD" pnpm --filter @suppernote/dashboard typecheck
run_step "TYPECHECK API" pnpm --filter @suppernote/api typecheck
run_step "ESLINT CIBLÉ" pnpm --filter @suppernote/dashboard exec eslint src/app/dashboard/page.tsx src/app/dashboard/page.test.tsx src/app/dashboard/_pilotage e2e/dashboard.spec.ts e2e/dashboard-viewport.spec.ts e2e/support/pilotage-fixtures.ts
run_step "ESLINT DASHBOARD COMPLET" pnpm --filter @suppernote/dashboard exec eslint src
run_step "LINT CSS" pnpm lint:css
run_step "VITEST DASHBOARD CIBLÉ" pnpm --filter @suppernote/dashboard exec vitest run src/app/dashboard/_pilotage/__tests__ src/app/dashboard/page.test.tsx src/app/dashboard/__tests__/DashboardJourneys.test.tsx
run_step "VITEST DASHBOARD COMPLET" pnpm --filter @suppernote/dashboard exec vitest run
run_step "VITEST API CIBLÉ + ONBOARDING TONE + P0" pnpm --filter @suppernote/api exec vitest run src/modules/service-context src/modules/decisions src/modules/dashboard src/modules/reservations/__tests__/reservation-confirmation-conditions.test.ts src/modules/restaurants/__tests__/onboarding-tone.test.ts src/shared/timezone/__tests__/restaurant-day.test.ts

echo "OK verifications-lotg"
