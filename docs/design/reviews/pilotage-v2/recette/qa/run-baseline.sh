#!/usr/bin/env bash
set -u
cd /Users/hamza/Projects/Suppernote
OUT="docs/design/reviews/pilotage-v2/preuves/qa/00-baseline.txt"
mkdir -p docs/design/reviews/pilotage-v2/preuves/qa
: > "$OUT"
{
  echo "=== DATE DÉBUT QA ==="
  date '+%Y-%m-%d %H:%M:%S %Z'
  echo ""
  echo "=== BRANCHE / HEAD ==="
  git rev-parse --abbrev-ref HEAD
  git rev-parse HEAD
  echo ""
  echo "=== git status --short (complet) ==="
  git status --short
  echo ""
  echo "=== git diff --stat (complet) ==="
  git diff --stat
  echo ""
  echo "=== git status --short (périmètre Pilotage V2) ==="
  git status --short -- apps/dashboard/src/app/dashboard/page.tsx apps/dashboard/src/app/dashboard/page.test.tsx apps/dashboard/src/app/dashboard/__tests__/DashboardJourneys.test.tsx apps/dashboard/src/app/dashboard/_pilotage apps/dashboard/e2e/dashboard.spec.ts apps/dashboard/e2e/dashboard-viewport.spec.ts apps/dashboard/e2e/support/pilotage-fixtures.ts apps/api/src/modules/service-context apps/api/src/modules/decisions docs/design/reviews/pilotage-v2
  echo ""
  echo "=== git diff --stat (fichiers suivis du périmètre) ==="
  git diff --stat -- apps/dashboard/src/app/dashboard/page.tsx apps/dashboard/src/app/dashboard/page.test.tsx apps/dashboard/src/app/dashboard/__tests__/DashboardJourneys.test.tsx apps/dashboard/e2e/dashboard.spec.ts apps/dashboard/e2e/dashboard-viewport.spec.ts
  echo ""
  echo "=== Dépendances : git diff package.json / lock ==="
  git diff --stat -- package.json pnpm-lock.yaml apps/dashboard/package.json apps/api/package.json apps/widget/package.json packages/database/package.json packages/shared/package.json packages/config/package.json
  echo "(vide = aucune modification)"
  echo ""
  echo "=== Fichiers P0/réservation dans le working tree (travail distinct préexistant) ==="
  git diff --stat -- apps/api/src/modules/reservations apps/api/src/modules/reservation-payments | tail -n 20
  echo ""
  echo "=== Horodatage : fichiers P0 vs fichiers Pilotage ==="
  stat -f '%Sm %N' -t '%Y-%m-%d %H:%M' apps/api/src/modules/reservations/reservation-confirmation-conditions.ts apps/api/src/modules/service-context/service-context.service.ts apps/api/src/modules/decisions/decision.routes.ts apps/dashboard/src/app/dashboard/_pilotage/service-context.ts apps/dashboard/src/app/dashboard/_pilotage/__fixtures__/scenarios.ts apps/dashboard/src/app/dashboard/page.tsx 2>/dev/null
  echo ""
  echo "=== Codes HTTP initiaux ==="
  echo "dashboard /dashboard : $(curl -s -o /dev/null -w '%{http_code}' http://localhost:3000/dashboard)"
  echo "dashboard /dashboard/calls : $(curl -s -o /dev/null -w '%{http_code}' http://localhost:3000/dashboard/calls)"
  echo "api /health : $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:4000/health)"
  echo "api /dashboard/service-context : $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:4000/dashboard/service-context)"
  echo "proxy /api/proxy/dashboard/service-context : $(curl -s -o /dev/null -w '%{http_code}' http://localhost:3000/api/proxy/dashboard/service-context)"
  echo "api health body : $(curl -s http://127.0.0.1:4000/health | head -c 400)"
  echo ""
  echo "=== Ports ==="
  lsof -nP -iTCP:3000 -sTCP:LISTEN 2>/dev/null | tail -n 2
  lsof -nP -iTCP:4000 -sTCP:LISTEN 2>/dev/null | tail -n 2
  lsof -nP -iTCP:4100 -sTCP:LISTEN 2>/dev/null | tail -n 2
  lsof -nP -iTCP:5433 -sTCP:LISTEN 2>/dev/null | tail -n 2
  echo ""
  echo "=== Captures avant : inventaire ==="
  ls -la docs/design/reviews/pilotage-v2/captures/avant/*.png 2>/dev/null
  echo ""
  echo "=== Audit statique interdits (production _pilotage + page.tsx) ==="
  echo "-- hex / classes arbitraires couleur / uppercase / tracking-wide / text-[10px] / text-[11px] --"
  grep -rnE "#[0-9a-fA-F]{3,8}\b|bg-\[|border-\[|tracking-wide|uppercase|text-\[10px\]|text-\[11px\]" apps/dashboard/src/app/dashboard/page.tsx apps/dashboard/src/app/dashboard/_pilotage/*.tsx apps/dashboard/src/app/dashboard/_pilotage/*.ts 2>/dev/null || echo "(aucun)"
  echo "-- console.log --"
  grep -rn "console\.log" apps/dashboard/src/app/dashboard/page.tsx apps/dashboard/src/app/dashboard/_pilotage/*.tsx apps/dashboard/src/app/dashboard/_pilotage/*.ts 2>/dev/null || echo "(aucun)"
  echo "-- contrôles date/heure --"
  grep -rnE "type=\"(time|date|datetime-local)\"" apps/dashboard/src/app/dashboard/page.tsx apps/dashboard/src/app/dashboard/_pilotage/*.tsx 2>/dev/null || echo "(aucun)"
  echo "-- PII / secrets dans docs pilotage-v2 (hors preuves historiques) --"
  grep -rnE "\+33[0-9]{9}|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}|(sk|pk|rk)_(live|test)_[A-Za-z0-9]{10,}|eyJ[A-Za-z0-9_-]{20,}" docs/design/reviews/pilotage-v2/PROGRESS.md docs/design/reviews/pilotage-v2/01-AUDIT.md docs/design/reviews/pilotage-v2/02-DESIGN-DECISIONS.md docs/design/reviews/pilotage-v2/03-DATA-AND-INTERACTIONS.md docs/design/reviews/pilotage-v2/recette 2>/dev/null | grep -vE "interdit@example.fr|\+336\*{4}0000|example" || echo "(aucune PII/secret hors marqueurs de test)"
} > "$OUT" 2>&1
cp /tmp/status_qa_start.txt docs/design/reviews/pilotage-v2/preuves/qa/00-git-status-start.txt 2>/dev/null || true
echo "OK baseline -> $OUT"
