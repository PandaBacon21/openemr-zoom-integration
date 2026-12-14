#!/bin/bash
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"

read_dotenv_value() {
  local key="$1"
  local file="$ROOT_DIR/.env"
  local line
  local value

  [ -f "$file" ] || return 0

  line=$(grep -E "^${key}=" "$file" | tail -n 1 || true)
  [ -n "$line" ] || return 0

  value="${line#*=}"
  value="${value%$'\r'}"

  if [[ "${value:0:1}" == "\"" && "${value: -1}" == "\"" ]]; then
    value="${value:1:${#value}-2}"
  elif [[ "${value:0:1}" == "'" && "${value: -1}" == "'" ]]; then
    value="${value:1:${#value}-2}"
  fi

  printf '%s' "$value"
}

DOTENV_MYSQL_ROOT_PASSWORD="$(read_dotenv_value MYSQL_ROOT_PASSWORD)"
DOTENV_MARIADB_CONTAINER="$(read_dotenv_value MARIADB_CONTAINER)"
DOTENV_OPENEMR_DB_NAME="$(read_dotenv_value OPENEMR_DB_NAME)"
DOTENV_OPENEMR_PUBLIC_URL="$(read_dotenv_value OPENEMR_PUBLIC_URL)"
DOTENV_DEMO_USER_PASSWORD="$(read_dotenv_value DEMO_USER_PASSWORD)"
DOTENV_OPENEMR_CONTAINER="$(read_dotenv_value OPENEMR_CONTAINER)"

DB_ROOT_PASS=${MYSQL_ROOT_PASSWORD:-${DOTENV_MYSQL_ROOT_PASSWORD:-change-me-db-root}}
DB_CONTAINER=${MARIADB_CONTAINER:-${DOTENV_MARIADB_CONTAINER:-mariadb-emr}}
DB_NAME=${OPENEMR_DB_NAME:-${DOTENV_OPENEMR_DB_NAME:-openemr}}
# Public OpenEMR URL drives environment-specific globals (e.g. the patient
# portal address). Falls back to the dev host port so a bare local seed still
# produces a working (if non-TLS) portal link.
OPENEMR_PUBLIC_URL=${OPENEMR_PUBLIC_URL:-${DOTENV_OPENEMR_PUBLIC_URL:-http://localhost:8300}}
# Login password for every seeded staff user and patient-portal account.
# Lives only in the gitignored .env, so it never reaches the repo.
DEMO_USER_PASSWORD=${DEMO_USER_PASSWORD:-$DOTENV_DEMO_USER_PASSWORD}
OPENEMR_CONTAINER=${OPENEMR_CONTAINER:-${DOTENV_OPENEMR_CONTAINER:-openemr}}

if [ -z "$DEMO_USER_PASSWORD" ]; then
  echo "ERROR: DEMO_USER_PASSWORD is not set. Add it to .env — it becomes the" >&2
  echo "       login password for every seeded staff user and patient." >&2
  exit 1
fi

# Hash with OpenEMR's own PHP so the format is exactly what OpenEMR verifies
# ($2y$ bcrypt, cost 12). The password reaches the container through the
# environment (-e NAME with no value inherits it), never the command line, so
# it can't show up in `ps` and quotes or $ in it can't break the command.
# `|| true` keeps set -e from exiting silently; the format check below reports.
DEMO_PASSWORD_HASH=$(ZOOMLY_DEMO_PW="$DEMO_USER_PASSWORD" \
  docker exec -e ZOOMLY_DEMO_PW "$OPENEMR_CONTAINER" \
  php -r 'echo password_hash(getenv("ZOOMLY_DEMO_PW"), PASSWORD_BCRYPT, ["cost" => 12]);' \
  || true)

# Only a well-formed bcrypt hash ([./A-Za-z0-9$] only) is ever written into
# the SQL stream, so it is safe inside single quotes.
if [[ ! "$DEMO_PASSWORD_HASH" =~ ^\$2y\$12\$[./A-Za-z0-9]{53}$ ]]; then
  echo "ERROR: could not hash DEMO_USER_PASSWORD in the '$OPENEMR_CONTAINER' container." >&2
  echo "       Is OpenEMR running? (set OPENEMR_CONTAINER if it has a different name)" >&2
  exit 1
fi

echo "Seeding demo data into $DB_CONTAINER..."
# Seed is split into 7 ordered files (01_globals.sql through 07_clinical_data.sql).
# Cat them in order into a single mariadb session so SQL session variables
# (@zoom_*_catid, @recurrspec, @location) persist across file boundaries.
# Prepend session variables so the ordered SQL files (which run in one mariadb
# session) can build environment-specific globals from the deployment domain
# and set every seeded login's password hash (@demo_password_hash).
{ printf "SET @openemr_public_url = '%s';\n" "$OPENEMR_PUBLIC_URL";
  printf "SET @demo_password_hash = '%s';\n" "$DEMO_PASSWORD_HASH";
  cat "$SCRIPT_DIR"/0[1-7]_*.sql; } \
  | docker exec -i "$DB_CONTAINER" mariadb -u root -p"$DB_ROOT_PASS" "$DB_NAME"

echo "Done."
