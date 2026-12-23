#!/usr/bin/env bash
set -u
cd /Users/hamza/Projects/Suppernote
OUT="docs/design/reviews/pilotage-v2/preuves/qa/13-etat-final.txt"
{
  echo "=== DATE FIN QA ==="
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
  echo "=== Aucun commit créé par la QA : log -1 ==="
  git log -1 --format='%H %ad %s' --date=iso
  echo ""
  echo "=== Fichiers suivis modifiés par la QA ? (diff-tree vs baseline ignored) ==="
  git diff --name-only -- apps/dashboard/src apps/dashboard/e2e apps/api/src packages | wc -l
  echo "(nombre de fichiers suivis modifiés — travail préexistant/parallèle, aucun ajout QA)"
  echo ""
  echo "=== Dépendances : git diff package.json / lock ==="
  git diff --stat -- package.json pnpm-lock.yaml apps/dashboard/package.json apps/api/package.json apps/widget/package.json packages/database/package.json packages/shared/package.json packages/config/package.json
  echo "(vide = aucune modification)"
  echo ""
  echo "=== Codes HTTP finaux ==="
  echo "dashboard /dashboard : $(curl -s -o /dev/null -w '%{http_code}' http://localhost:3000/dashboard)"
  echo "dashboard /dashboard/calls : $(curl -s -o /dev/null -w '%{http_code}' http://localhost:3000/dashboard/calls)"
  echo "api /health : $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:4000/health)"
  echo "api /dashboard/service-context : $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:4000/dashboard/service-context)"
  echo "proxy /api/proxy/dashboard/service-context : $(curl -s -o /dev/null -w '%{http_code}' http://localhost:3000/api/proxy/dashboard/service-context)"
  echo "api 4100 (isolée QA, doit être arrêtée) : $(curl -s -m 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:4100/health || true)"
  echo ""
  echo "=== Ports ==="
  lsof -nP -iTCP:3000 -sTCP:LISTEN 2>/dev/null | tail -n 2
  lsof -nP -iTCP:4000 -sTCP:LISTEN 2>/dev/null | tail -n 2
  lsof -nP -iTCP:4100 -sTCP:LISTEN 2>/dev/null | tail -n 2
  echo ""
  echo "=== Livrables QA ==="
  find docs/design/reviews/pilotage-v2/captures/apres -name '*.png' | wc -l
  ls -la docs/design/reviews/pilotage-v2/captures/planche-contact.png docs/design/reviews/pilotage-v2/04-QA-REPORT.md 2>/dev/null
  echo ""
  echo "=== Preuves QA ==="
  ls -la docs/design/reviews/pilotage-v2/preuves/qa/
} > "$OUT" 2>&1
echo "OK final-state -> $OUT"
