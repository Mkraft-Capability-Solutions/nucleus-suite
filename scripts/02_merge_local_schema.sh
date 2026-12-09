#!/usr/bin/env bash
# Step 2: build a clean local database from every migration in db/migrations and dump the merged schema.
set -euo pipefail
cd "$(dirname "$0")/.."
PG_BIN="${PG_BIN:-/usr/local/opt/postgresql@18/bin}"
LOCAL_ADMIN="${LOCAL_ADMIN_URL:-postgresql://$(whoami)@localhost:5432/postgres}"
DB=nucleus_schema_merge
LOCAL_URL="postgresql://$(whoami)@localhost:5432/$DB"
mkdir -p db logs
psql "$LOCAL_ADMIN" -v ON_ERROR_STOP=1 -q -c "drop database if exists $DB" -c "create database $DB" > logs/02_merge.log 2>&1
MIGRATION_DATABASE_DRIVER=postgres MIGRATION_DATABASE_URL="$LOCAL_URL" DATABASE_URL="$LOCAL_URL" NUCLEUS_ENV_FILE=/dev/null npx tsx scripts/migrate.ts >> logs/02_merge.log 2>&1
"$PG_BIN/pg_dump" --schema-only --no-owner --no-privileges --schema=public --schema=app --schema=drizzle "$LOCAL_URL" > db/local_merged_schema.sql 2>> logs/02_merge.log
echo "tables: $(grep -c '^CREATE TABLE' db/local_merged_schema.sql)" | tee -a logs/02_merge.log
