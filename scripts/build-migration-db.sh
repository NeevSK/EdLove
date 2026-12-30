#!/usr/bin/env bash
# Builds a throwaway Postgres database from apps/gurudevi-mobile/supabase/migrations, in order,
# so the schema the migrations make can be compared with the model, the API and the clients
# without the live database. Usage: scripts/build-migration-db.sh <database-url-of-an-empty-db>
# Supabase puts extensions on the search path; so does every psql call here.
# Prints each migration that raised an error; exits 1 if any did.
set -euo pipefail
url="${1:?database url}"
here="$(cd "$(dirname "$0")" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
# Roles are shared by the whole server, so on a second build their creation fails harmlessly.
psql "$url" -X -q -f "$here/lib/migration-db/prelude.sql" >/dev/null 2>&1 || true
failed=0
for file in "$here"/../apps/gurudevi-mobile/supabase/migrations/*.sql; do
  name="$(basename "$file")"
  python3 -I "$here/lib/migration-db/strip.py" "$file" "$work/$name"
  errors="$(PGOPTIONS='-c search_path=public,extensions' psql "$url" -X -q -f "$work/$name" 2>&1 | grep ERROR || true)"
  if [ -n "$errors" ]; then
    failed=1
    echo "$name"
    echo "$errors" | sed 's/^/  /'
  fi
done
exit "$failed"
