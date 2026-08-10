#!/bin/bash
# Runs once, after 01-init.sh, on first initialisation of the data volume.
#
# Creates a LEAST-PRIVILEGE runtime role, so the application does not have to
# connect as the superuser that owns the schema.
#
# Why this matters more here than in most apps: the ledger's append-only rule is
# enforced by a trigger *because* the app connects as the table owner, and
# owners bypass their own REVOKEs. A non-owner runtime role gets both defences —
# the trigger AND real grants — and a compromised app credential can no longer
# ALTER TABLE its way around the audit trail, drop the trigger, or read
# pg_authid.
#
# Opt-in, like the Redis password: with APP_DB_PASSWORD unset nothing is
# created and every existing dev setup keeps working against the owner URL.
# To adopt it:
#
#   1. set APP_DB_PASSWORD in .env and recreate the volume (or run this by hand)
#   2. point DATABASE_URL at kudora_app; keep DIRECT_DATABASE_URL (migrations,
#      `prisma migrate`) on the owner — migrations legitimately need DDL.
#
# The GRANTs are deliberately table-wide rather than a hand-kept list: the app
# reads and writes every table it owns the data of, and a forgotten grant after
# a migration is an outage. What the role does NOT get is DDL, and that is the
# entire point.
set -euo pipefail

if [ -z "${APP_DB_PASSWORD:-}" ]; then
	echo "APP_DB_PASSWORD not set — skipping app role creation (dev default)"
	exit 0
fi

MAIN_DB="${POSTGRES_DB:-kudora}"
APP_ROLE="kudora_app"

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$MAIN_DB" <<-EOSQL
	CREATE ROLE "${APP_ROLE}" LOGIN PASSWORD '${APP_DB_PASSWORD}' NOSUPERUSER NOCREATEDB NOCREATEROLE;

	GRANT CONNECT ON DATABASE "${MAIN_DB}" TO "${APP_ROLE}";
	GRANT USAGE ON SCHEMA public TO "${APP_ROLE}";

	-- Everything DML, nothing DDL. New tables from future migrations inherit the
	-- same grants via the default privileges below, so a deploy cannot forget one.
	GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${APP_ROLE}";
	GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${APP_ROLE}";
	ALTER DEFAULT PRIVILEGES FOR ROLE "${POSTGRES_USER}" IN SCHEMA public
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO "${APP_ROLE}";
	ALTER DEFAULT PRIVILEGES FOR ROLE "${POSTGRES_USER}" IN SCHEMA public
		GRANT USAGE, SELECT ON SEQUENCES TO "${APP_ROLE}";
EOSQL

echo "app role ${APP_ROLE} created with DML-only grants on ${MAIN_DB}"
