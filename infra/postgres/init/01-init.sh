#!/bin/bash
# Runs once, on first initialisation of the Postgres data volume.
#
# Creates the shadow database Prisma Migrate needs (we hand-write several raw SQL
# migrations, so `migrate dev` must diff against a clean shadow), and installs the
# extensions the schema depends on.
set -euo pipefail

MAIN_DB="${POSTGRES_DB:-kudora}"
SHADOW_DB="${MAIN_DB}_shadow"
TEST_DB="${MAIN_DB}_test"

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$MAIN_DB" <<-EOSQL
	CREATE DATABASE "${SHADOW_DB}" OWNER "${POSTGRES_USER}";
	CREATE DATABASE "${TEST_DB}" OWNER "${POSTGRES_USER}";
EOSQL

for db in "$MAIN_DB" "$SHADOW_DB" "$TEST_DB"; do
	psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$db" <<-EOSQL
		-- Fuzzy recipient search over User.displayName (§6.1 composer).
		CREATE EXTENSION IF NOT EXISTS pg_trgm;
		-- Accent-insensitive search, so "Tomas" matches "Tomás".
		CREATE EXTENSION IF NOT EXISTS unaccent;
		-- Query timing visibility for the explorer's heavier filters.
		CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
	EOSQL
	echo "extensions installed on ${db}"
done

echo "postgres init complete: ${MAIN_DB}, ${SHADOW_DB}, ${TEST_DB}"
