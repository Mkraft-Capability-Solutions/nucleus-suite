#!/usr/bin/env bash
# Steps 8–11 runner. Accounts are the domain demo users (IT company); the password comes from
# NUCLEUS_DEMO_PASSWORD (env only). Usage: NUCLEUS_DEMO_PASSWORD=… scripts/09_run_ui.sh [playwright args]
set -euo pipefail
cd "$(dirname "$0")/.."
: "${NUCLEUS_DEMO_PASSWORD:?set NUCLEUS_DEMO_PASSWORD}"
export NUCLEUS_BASE_URL="${NUCLEUS_BASE_URL:-http://localhost:9000}"
declare -A USERS=(
  [SUPERADMIN]=superadmin@nucleus.com [HRADMIN]=aditi.rao@nexora.demo [PAYROLL]=kunal.bhatt@nexora.demo
  [RECRUITER]=ishita.menon@nexora.demo [MANAGER]=rahul.deshpande@nexora.demo [FINANCE]=sunita.agarwal@nexora.demo
  [AUDITOR]=vivek.saxena@nexora.demo [EMPLOYEE]=pranav.kulkarni@nexora.demo
)
for role in "${!USERS[@]}"; do
  export "NUCLEUS_USER_${role}_EMAIL=${USERS[$role]}" "NUCLEUS_USER_${role}_PASSWORD=${NUCLEUS_DEMO_PASSWORD}"
done
mkdir -p logs reports
npx playwright test -c playwright.nucleus.config.ts "$@"
