#!/usr/bin/env bash
# Vérifications techniques Lot F — rejouable, écrit sur stdout.
set -u
ROOT=/Users/hamza/Projects/Suppernote
cd "$ROOT" || exit 1
PREUVES="$ROOT/docs/design/reviews/pilotage-v2/preuves/lot-f"

echo "== Lot F — vérifications techniques ($(date '+%Y-%m-%d %H:%M:%S %Z')) =="
echo "branche: $(git branch --show-current) | fichiers staged: $(git diff --cached --name-only | wc -l | tr -d ' ') | dernier commit: $(git log -1 --format='%h %s')"
echo

echo "== 1. typecheck dashboard =="
pnpm --filter @suppernote/dashboard typecheck 2>&1 | tail -n 6
echo "TYPECHECK_EXIT=${PIPESTATUS[0]}"
echo

echo "== 2. ESLint ciblé (page.tsx, page.test.tsx, _pilotage) =="
(cd apps/dashboard && pnpm exec eslint src/app/dashboard/page.tsx src/app/dashboard/page.test.tsx src/app/dashboard/_pilotage --max-warnings=0 2>&1 | tail -n 8; echo "ESLINT_EXIT=${PIPESTATUS[0]}")
echo

echo "== 3. Vitest ciblé (_pilotage/__tests__, page.test.tsx, DashboardJourneys.test.tsx) =="
(cd apps/dashboard && pnpm exec vitest run src/app/dashboard/_pilotage/__tests__ src/app/dashboard/page.test.tsx src/app/dashboard/__tests__/DashboardJourneys.test.tsx 2>&1 | tail -n 10; echo "VITEST_EXIT=${PIPESTATUS[0]}")
echo

echo "== 4. pnpm lint:css =="
pnpm lint:css 2>&1 | tail -n 5
echo "LINT_CSS_EXIT=${PIPESTATUS[0]}"
echo

echo "== 5. pnpm verify:precommit =="
pnpm verify:precommit 2>&1 | tail -n 5
echo "PRECOMMIT_EXIT=${PIPESTATUS[0]}"
echo

echo "== 6. Grep classes interdites (fichiers de production Pilotage, hors tests/fixtures) =="
echo "-- uppercase / tracking-wide / text-[10px] / text-[11px] (hors first-letter:uppercase) --"
grep -rnE 'uppercase|tracking-wide|tracking-wider|tracking-widest|text-\[10px\]|text-\[11px\]' \
  apps/dashboard/src/app/dashboard/_pilotage/*.tsx apps/dashboard/src/app/dashboard/_pilotage/*.ts apps/dashboard/src/app/dashboard/page.tsx \
  | grep -v 'first-letter:uppercase' || echo "(aucune occurrence)"
echo "-- hex couleur / dégradé / glassmorphism / halo --"
grep -rnE '#[0-9a-fA-F]{3,8}\b|bg-gradient|bg-\[|from-|via-|to-|backdrop-blur|shadow-\[' \
  apps/dashboard/src/app/dashboard/_pilotage/*.tsx apps/dashboard/src/app/dashboard/_pilotage/*.ts apps/dashboard/src/app/dashboard/page.tsx \
  | grep -vE 'first-letter:uppercase' || echo "(aucune occurrence)"
echo "-- animations (hors motion-safe:animate-in/fade-in/spin de chargement) --"
grep -rnE 'animate-(bounce|pulse|ping)|motion-safe:animate-(bounce|pulse|ping)' \
  apps/dashboard/src/app/dashboard/_pilotage/*.tsx apps/dashboard/src/app/dashboard/page.tsx \
  || echo "(aucune occurrence)"
echo "-- animate-spin (uniquement Loader2 pendant un chargement, conditionnel) --"
grep -rn 'animate-spin' apps/dashboard/src/app/dashboard/_pilotage/*.tsx apps/dashboard/src/app/dashboard/page.tsx || echo "(aucune occurrence)"
echo "-- first-letter:uppercase (date de service, majuscule initiale uniquement) --"
grep -rn 'first-letter:uppercase' apps/dashboard/src/app/dashboard/_pilotage/*.tsx apps/dashboard/src/app/dashboard/page.tsx || echo "(aucune occurrence)"
echo "-- imports de fixtures dans le bundle de production --"
grep -rn '__fixtures__' apps/dashboard/src/app/dashboard/_pilotage/*.tsx apps/dashboard/src/app/dashboard/_pilotage/*.ts apps/dashboard/src/app/dashboard/page.tsx || echo "(aucune occurrence)"
echo

echo "== 7. Captures après : dimensions réelles (en-tête PNG vs nom de fichier) =="
python3 "$PREUVES/check-png-dims.py"
echo

echo "== 8. Contrastes calculés (contrast-calc.cjs) =="
cat "$PREUVES/contrast-calc.txt"
echo

echo "== 9. Mesures navigateur (revue avant/après, verifs, probe) =="
python3 "$PREUVES/resume-lotf.py"
