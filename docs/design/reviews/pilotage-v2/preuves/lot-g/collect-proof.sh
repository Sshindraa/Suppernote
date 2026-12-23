#!/usr/bin/env bash
set -u
cd /Users/hamza/Projects/Suppernote
OUT="docs/design/reviews/pilotage-v2/preuves/lot-g/git-status-lotg.txt"
: > "$OUT"
{
  echo "=== DATE ==="
  date
  echo ""
  echo "=== BRANCHE ==="
  git rev-parse --abbrev-ref HEAD
  echo ""
  echo "=== git status --short (périmètre Pilotage) ==="
  git status --short -- apps/dashboard/src/app/dashboard/page.tsx apps/dashboard/src/app/dashboard/page.test.tsx apps/dashboard/src/app/dashboard/__tests__/DashboardJourneys.test.tsx apps/dashboard/src/app/dashboard/_pilotage apps/dashboard/e2e/dashboard.spec.ts apps/dashboard/e2e/dashboard-viewport.spec.ts apps/dashboard/e2e/support/pilotage-fixtures.ts apps/api/src/modules/service-context apps/api/src/modules/decisions apps/api/src/modules/service-book-memory apps/api/src/shared/timezone docs/design/reviews/pilotage-v2
  echo ""
  echo "=== git diff --stat (fichiers suivis du périmètre) ==="
  git diff --stat -- apps/dashboard/src/app/dashboard/page.tsx apps/dashboard/src/app/dashboard/page.test.tsx apps/dashboard/src/app/dashboard/__tests__/DashboardJourneys.test.tsx apps/dashboard/e2e/dashboard.spec.ts apps/dashboard/e2e/dashboard-viewport.spec.ts
  echo ""
  echo "=== Aucune dépendance ajoutée : git diff package.json / lock ==="
  git diff --stat -- package.json pnpm-lock.yaml apps/dashboard/package.json apps/api/package.json apps/widget/package.json packages/database/package.json packages/shared/package.json packages/config/package.json
  echo "(vide = aucune modification)"
  echo ""
  echo "=== Fichiers P0/réservation dans le working tree (travail distinct préexistant, non modifié par Pilotage) ==="
  git diff --stat -- apps/api/src/modules/reservations apps/api/src/modules/reservation-payments | tail -n 20
  echo ""
  echo "=== Horodatage : fichiers P0 vs fichiers Pilotage ==="
  stat -f '%Sm %N' -t '%Y-%m-%d %H:%M' apps/api/src/modules/reservations/reservation-confirmation-conditions.ts apps/api/src/modules/service-context/service-context.routes.ts apps/api/src/modules/decisions/decision.routes.ts apps/dashboard/src/app/dashboard/_pilotage/service-context.ts apps/dashboard/src/app/dashboard/_pilotage/__fixtures__/scenarios.ts 2>/dev/null
  echo ""
  echo "=== Audit statique des interdits (_pilotage + page.tsx, fichiers de production) ==="
  echo "-- hex / classes arbitraires couleur / uppercase / tracking-wide / text-[10px] / text-[11px] --"
  grep -rnE "#[0-9a-fA-F]{3,8}\b|bg-\[|border-\[|tracking-wide|uppercase|text-\[10px\]|text-\[11px\]" apps/dashboard/src/app/dashboard/page.tsx apps/dashboard/src/app/dashboard/_pilotage/*.tsx apps/dashboard/src/app/dashboard/_pilotage/*.ts 2>/dev/null || echo "(aucun)"
  echo "-- console.log --"
  grep -rn "console\.log" apps/dashboard/src/app/dashboard/page.tsx apps/dashboard/src/app/dashboard/_pilotage/*.tsx apps/dashboard/src/app/dashboard/_pilotage/*.ts 2>/dev/null || echo "(aucun)"
  echo "-- contrôles date/heure --"
  grep -rnE "type=\"(time|date|datetime-local)\"" apps/dashboard/src/app/dashboard/page.tsx apps/dashboard/src/app/dashboard/_pilotage/*.tsx 2>/dev/null || echo "(aucun)"
  echo "-- PII / secrets dans docs pilotage-v2 --"
  grep -rnE "\+33[0-9]{9}|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}|(sk|pk|rk)_(live|test)_[A-Za-z0-9]{10,}|eyJ[A-Za-z0-9_-]{20,}" docs/design/reviews/pilotage-v2/PROGRESS.md docs/design/reviews/pilotage-v2/01-AUDIT.md docs/design/reviews/pilotage-v2/02-DESIGN-DECISIONS.md docs/design/reviews/pilotage-v2/03-DATA-AND-INTERACTIONS.md docs/design/reviews/pilotage-v2/recette 2>/dev/null || echo "(aucune PII/secret)"
} >> "$OUT" 2>&1
echo "OK git-status-lotg"
