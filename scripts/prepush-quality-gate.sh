#!/usr/bin/env bash
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT"

export PATH="$HOME/.local/bin:$HOME/.npm-global/bin:/usr/local/opt/node@22/bin:$PATH"
export TURBO_TELEMETRY_DISABLED=1
export NEXT_TELEMETRY_DISABLED=1

# Les suites vitest complètes (API ~8 000 tests, dashboard ~1 590) sont
# déléguées à la CI (déjà requise sur chaque PR). Opt-in local : PREPUSH_TESTS=1.
RUN_TESTS="${PREPUSH_TESTS:-0}"

prepush_tests_note() {
  if [ "$RUN_TESTS" != "1" ]; then
    echo "prepush-quality-gate: tests complets délégués à la CI (aucun vitest complet lancé ici)."
    echo "  Cibler un fichier : pnpm --filter @suppernote/<paquet> exec vitest run <fichier>"
    echo "  Ou relancer toutes les suites : PREPUSH_TESTS=1 bash scripts/prepush-quality-gate.sh"
  fi
}

run_tests_enabled() {
  [ "$RUN_TESTS" = "1" ]
}

# Garde-fou : alerte si le système est sous pression mémoire avant le push.
# git pack-objects peut planter avec SIGBUS (signal 10) si le swap est saturé,
# même avec pack.threads=1. On warn, on ne fail pas (le fix est déjà en place
# via git config --global pack.threads 1).
if [ -x "$ROOT/scripts/quality/check-memory.sh" ]; then
  bash "$ROOT/scripts/quality/check-memory.sh" warn || true
fi

# Le vault est lu à chaque démarrage de session : alerte s'il regonfle.
if [ -x "$ROOT/scripts/quality/check-vault-size.sh" ]; then
  bash "$ROOT/scripts/quality/check-vault-size.sh" warn || true
fi

# Scoping tenant : échoue si un fichier API gagne un appel Prisma non scopé
# (nouveau modèle ou nouveau call site). La baseline ne peut que baisser.
if [ -f "$ROOT/scripts/quality/check-tenant-scoping.mjs" ]; then
  node "$ROOT/scripts/quality/check-tenant-scoping.mjs"
fi

# Garde-fous de qualification (R1-5) : logique de la cible de `db push` et
# sûreté des migrations. Les auto-tests couvrent les garde-fous eux-mêmes ;
# le dernier appel refuse une migration destructive non acquittée.
if [ -f "$ROOT/scripts/quality/check-db-push-target.mjs" ]; then
  node "$ROOT/scripts/quality/check-db-push-target.mjs" --self-test
fi
if [ -f "$ROOT/scripts/quality/check-migration-safety.mjs" ]; then
  node "$ROOT/scripts/quality/check-migration-safety.mjs" --self-test
  node "$ROOT/scripts/quality/check-migration-safety.mjs"
fi

BASE_REF="${SOKAR_BASE_REF:-origin/main}"
if ! git rev-parse --verify "$BASE_REF" >/dev/null 2>&1; then
  BASE_REF="HEAD~1"
fi

CHANGED=$(git diff --name-only "$BASE_REF"...HEAD 2>/dev/null || git diff --name-only HEAD~1...HEAD 2>/dev/null || true)
UNCOMMITTED=$(git diff --name-only --diff-filter=ACMR || true)
ALL_CHANGED=$(printf '%s\n%s\n' "$CHANGED" "$UNCOMMITTED" | sed '/^$/d' | sort -u)

if [ -z "$ALL_CHANGED" ]; then
  echo "prepush-quality-gate: no changed files detected; running node check only"
  pnpm node:check
  exit 0
fi

echo "prepush-quality-gate: changed files vs $BASE_REF"
echo "$ALL_CHANGED" | sed 's/^/  - /'

pnpm node:check

run_api=false
run_dashboard=false
run_packages=false
run_all=false

if printf '%s\n' "$ALL_CHANGED" | grep -Eq '^(package.json|pnpm-lock.yaml|turbo.json|tsconfig.json|\.github/workflows/)'; then
  run_all=true
fi
if printf '%s\n' "$ALL_CHANGED" | grep -Eq '^(apps/api|packages/database|packages/config|packages/shared)/'; then
  run_api=true
fi
if printf '%s\n' "$ALL_CHANGED" | grep -Eq '^(apps/dashboard|packages/config|packages/shared)/'; then
  run_dashboard=true
fi
if printf '%s\n' "$ALL_CHANGED" | grep -Eq '^packages/'; then
  run_packages=true
fi

if [ "$run_all" = true ]; then
  pnpm turbo typecheck
  pnpm lint
  if run_tests_enabled; then
    pnpm turbo test
  else
    prepush_tests_note
  fi
  echo "prepush-quality-gate: PASS"
  exit 0
fi

if [ "$run_packages" = true ]; then
  pnpm turbo typecheck --filter=@suppernote/config --filter=@suppernote/database --filter=@suppernote/shared
  if run_tests_enabled; then
    pnpm turbo test --filter=@suppernote/config --filter=@suppernote/database --filter=@suppernote/shared
  fi
fi

if [ "$run_api" = true ]; then
  # Un seul appel turbo pour typecheck + lint (économise 2 startups pnpm)
  pnpm turbo run typecheck lint --filter=@suppernote/api...

  if run_tests_enabled; then
    # On skip les tests voice si aucun fichier voice n'a changé
    # (119 tests voice, isolation pour gagner du temps prepush)
    if printf '%s\n' "$ALL_CHANGED" | grep -Eq '^apps/api/src/modules/voice/'; then
      pnpm turbo test --filter=@suppernote/api...
    else
      echo "prepush-quality-gate: voice tests unchanged, running API tests without voice..."
      pnpm turbo test --filter=@suppernote/api -- --exclude '**/voice/**'
    fi
  fi
fi

if [ "$run_dashboard" = true ]; then
  pnpm turbo typecheck --filter=@suppernote/dashboard...
  pnpm --filter @suppernote/dashboard lint
  if run_tests_enabled; then
    pnpm turbo test --filter=@suppernote/dashboard...
  fi
fi

prepush_tests_note

echo "prepush-quality-gate: PASS"
