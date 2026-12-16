#!/usr/bin/env bash
# Copies the local database (docker compose service "postgres") into an EMPTY
# Supabase project: schema, data, Prisma's migration history, triggers.
#
#   SUPABASE_SESSION_URL='postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres' \
#     scripts/supabase/copy-local-db.sh
#
# Use the "Session pooler" string (port 5432): it works over IPv4, and a restore
# needs a session. Never the "Transaction pooler" (6543), which the app uses.
# The pg tools run inside the local container, so nothing needs installing.
set -euo pipefail

: "${SUPABASE_SESSION_URL:?Set SUPABASE_SESSION_URL to the Supabase session pooler connection string}"
CONTAINER="${CONTAINER:-lege-postgres-1}"
HERE="$(cd "$(dirname "$0")" && pwd)"
WORK="$(mktemp -d)"
DUMP="$WORK/lege.dump"
trap 'rm -rf "$WORK"' EXIT

echo "1/4 Dumping the local database from $CONTAINER ..."
docker exec "$CONTAINER" sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --no-owner --no-privileges --schema=public' > "$DUMP"
ls -lh "$DUMP" | awk '{print "    dump size: " $5}'

echo "2/4 Checking that the target is empty ..."
TABLES=$(docker exec -i "$CONTAINER" psql "$SUPABASE_SESSION_URL" -Atc "select count(*) from pg_tables where schemaname = 'public'")
if [ "$TABLES" != "0" ]; then
  echo "    The Supabase public schema already has $TABLES tables. Refusing to restore over them." >&2
  exit 1
fi

echo "3/4 Restoring into Supabase (data first, then indexes, constraints and triggers) ..."
# The immutability triggers are created after the data, so the copy needs no
# superuser switch (Supabase gives none).
# The target already has the "public" schema, so its CREATE SCHEMA entry is left out.
REMOTE="/tmp/lege-copy-$$"
docker exec "$CONTAINER" mkdir -p "$REMOTE"
docker cp -q "$DUMP" "$CONTAINER:$REMOTE/lege.dump"
docker exec "$CONTAINER" sh -c "pg_restore -l $REMOTE/lege.dump | grep -v ' SCHEMA - public ' > $REMOTE/list"
restore_status=0
docker exec "$CONTAINER" pg_restore --no-owner --no-privileges --exit-on-error -L "$REMOTE/list" -d "$SUPABASE_SESSION_URL" "$REMOTE/lege.dump" || restore_status=$?
docker exec "$CONTAINER" rm -rf "$REMOTE"
[ "$restore_status" = "0" ] || { echo "    Restore failed (exit $restore_status)." >&2; exit "$restore_status"; }

echo "4/4 Closing the Data API to the public roles ..."
docker exec -i "$CONTAINER" psql "$SUPABASE_SESSION_URL" -v ON_ERROR_STOP=1 -q < "$HERE/lockdown.sql"

echo "Done. Row counts to compare with the local database:"
docker exec -i "$CONTAINER" psql "$SUPABASE_SESSION_URL" -Atc \
  "select 'ConsolidatedArticle', count(*) from \"ConsolidatedArticle\" union all select 'ConsolidatedChange', count(*) from \"ConsolidatedChange\" union all select 'LegalAct', count(*) from \"LegalAct\" union all select '_prisma_migrations', count(*) from _prisma_migrations"
