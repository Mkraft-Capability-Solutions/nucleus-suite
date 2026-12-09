#!/usr/bin/env bash
# Step 1: schema-only dump of the Neon reference (production) database.
# Uses the direct (unpooled) owner URL: NEON_REF_DB_URL, else MIGRATION_DATABASE_URL from .env.local.
set -euo pipefail
cd "$(dirname "$0")/.."
# Read the URL through dotenv (values are never printed).
URL="${NEON_REF_DB_URL:-$(node -e "require('dotenv').config({path:['.env.local','.env'],quiet:true});process.stdout.write(process.env.MIGRATION_DATABASE_URL||'')")}"
[ -n "$URL" ] || { echo "Set NEON_REF_DB_URL or MIGRATION_DATABASE_URL" >&2; exit 1; }
PG_DUMP="${PG_DUMP:-/usr/local/opt/postgresql@18/bin/pg_dump}"
mkdir -p db logs
"$PG_DUMP" --schema-only --no-owner --no-privileges --schema=public --schema=app --schema=drizzle "$URL" > db/neon_reference_schema.sql 2> logs/01_dump_neon.log
echo "tables: $(grep -c '^CREATE TABLE' db/neon_reference_schema.sql) functions: $(grep -c '^CREATE FUNCTION\|^CREATE OR REPLACE FUNCTION' db/neon_reference_schema.sql) indexes: $(grep -c '^CREATE .*INDEX' db/neon_reference_schema.sql) triggers: $(grep -c '^CREATE TRIGGER' db/neon_reference_schema.sql) types: $(grep -c '^CREATE TYPE' db/neon_reference_schema.sql)" | tee -a logs/01_dump_neon.log
