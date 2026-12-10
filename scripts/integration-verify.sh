#!/usr/bin/env bash
# Closes the verification gaps of the integrated application (docs/integration/VERIFICATION_REPORT.md section 5).
# Written by the integration owner in an environment WITHOUT registry access: this script itself has never been executed.
# Usage:   TEST_DATABASE_URL=postgres://user:pw@localhost:5432/recallmap_test bash scripts/integration-verify.sh
# Needs:   Node 24, npm registry access, PostgreSQL 16 (database name must contain "test"), a Git checkout (check:docs needs one).
# Runs every step even if one fails, prints a summary, and exits non-zero if any step failed. Never touches a non-test database.
set -u
: "${TEST_DATABASE_URL:?set TEST_DATABASE_URL (the database name must contain test)}"
case "$TEST_DATABASE_URL" in *test*) ;; *) echo "refusing: TEST_DATABASE_URL must contain 'test'"; exit 2;; esac
LOG=integration-verify.log; : > "$LOG"; RES=()
step() { local name="$1"; shift; echo "=== $name" | tee -a "$LOG"; if "$@" >>"$LOG" 2>&1; then RES+=("PASS  $name"); else RES+=("FAIL  $name (see $LOG)"); fi; }
echo "node $(node -v)  (the project targets Node 24)" | tee -a "$LOG"
step "npm ci"                      npm ci
step "typecheck"                   npm run typecheck
step "lint (baseline: 0 errors, 1 warning)" npm run lint
step "unit and component tests"    npm test
step "import cycles"               npm run check:cycles
step "documentation checks"        npm run check:docs
step "database tests (all migrations applied, 44 tables)" npm run test:db
drift() {
  # drizzle-kit must report no changes. If it writes files, the migrations and the schema or snapshots disagree: show and revert.
  npx drizzle-kit generate --name=drift_probe || return 1
  if [ -n "$(git status --porcelain drizzle)" ]; then git status --short drizzle; git checkout -- drizzle; git clean -fdq drizzle; echo "DRIFT: drizzle-kit proposed changes (reverted). Expected until snapshots for 0006-0009 are regenerated, see INT-1."; return 1; fi
}
step "drizzle-kit drift check"     drift
step "production build"            npm run build
step "real-server end-to-end"      npm run test:e2e
echo; echo "================ SUMMARY"; printf '%s\n' "${RES[@]}"
printf '%s\n' "${RES[@]}" | grep -q '^FAIL' && exit 1 || exit 0
