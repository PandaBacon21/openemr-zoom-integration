#!/bin/bash
#
# start-dev.sh — dev stack startup (renamed from start.sh).
#
# Behavior:
#   - Default: docker-compose.yml + auto-loaded docker-compose.override.yml.
#     The override carries the Flask dev server (FLASK_DEBUG, debug command,
#     live ./server/app mount) AND the openemr/patches/ bind mounts that shadow
#     the baked OpenEMR image. Edit a .php in openemr/patches/, refresh the page, mod_php
#     picks it up — no image rebuild. Bind-mounted files inherit host
#     ownership so the chmod block runs to fix perms to apache:apache + 644.
#     --profile non-prod includes DbGate.
#
#   - --baked: explicit `-f docker-compose.yml` skips the override entirely,
#     so OpenEMR runs from the baked zoomly-openemr:local image with no patch
#     shadowing, and zoom-bridge runs gunicorn-gevent (not the Flask dev
#     server). Use this to simulate staging/prod locally and confirm the
#     baked images work before deploying. No chmod block — the image already
#     has correct ownership.
#
#     --baked rebuilds both images first, because it cannot otherwise keep
#     that promise: it would start whatever images happen to exist, which may
#     be months old. The override hides this in default mode by mounting
#     ./server/app, ./server/migrations and ./server/alembic.ini over the
#     baked copies; --baked drops those mounts, so a stale zoom-bridge image
#     shows up as `alembic upgrade head` failing with "Can't locate revision
#     identified by '<rev>'" — the DB stamped at a migration the image has no
#     file for.
#
#     The build is deliberately NOT --no-cache. Docker invalidates COPY
#     layers on file content, so this is near-instant when nothing changed
#     and correct when something did. --no-cache is only needed to re-run the
#     non-content-addressed layers (apt / uv installs).
#
#   - --no-build: skip that rebuild for a plain restart. Only meaningful
#     alongside --baked; default mode never builds, since the bind mounts
#     make it unnecessary.
#
# Note the contrast with start-staging.sh / start-prod.sh, which never build:
# there, a restart silently rebuilding from a dirty working tree would be a
# real hazard, so `docker compose build` stays a separate deploy step. Here
# the whole point of --baked is the rehearsal, so it has to guarantee the
# images match the tree.
#
# On a fresh clone: copy docker-compose.override.yml.example to
# docker-compose.override.yml. Without that file, the default mode runs as
# if --baked were passed (no patch shadowing, gunicorn) — the stack still
# works, but you lose the fast-iteration loop.

set -e

BAKED=false
BUILD=true

for arg in "$@"; do
    case "$arg" in
        --baked)
            BAKED=true
            ;;
        --no-build)
            BUILD=false
            ;;
        *)
            echo "Unknown option: $arg" >&2
            echo "Usage: $(basename "$0") [--baked] [--no-build]" >&2
            exit 1
            ;;
    esac
done

if [[ "$BAKED" == true ]]; then
    if [[ "$BUILD" == true ]]; then
        # Both images, not just openemr: --baked runs the baked zoom-bridge too.
        echo "Building images so --baked runs what a deploy would run..."
        docker compose -f docker-compose.yml build openemr zoom-bridge
    fi

    echo "Starting Zoomly dev stack (--baked: image-authoritative, no override)..."
    docker compose -f docker-compose.yml --profile non-prod up -d

    echo "Waiting for OpenEMR to be healthy..."
    until docker exec openemr curl -sf http://localhost:80/ > /dev/null 2>&1; do
        echo "  OpenEMR not ready yet, waiting..."
        sleep 5
    done
else
    echo "Starting Zoomly dev stack (override active — Flask dev server + patches bind mounts)..."
    docker compose --profile non-prod up -d

    echo "Waiting for OpenEMR to be healthy..."
    until docker exec openemr curl -sf http://localhost:80/ > /dev/null 2>&1; do
        echo "  OpenEMR not ready yet, waiting..."
        sleep 5
    done

    echo "Fixing patch file permissions (bind-mounted, rw only)..."
    # :ro-mounted patches (AuthorizationController, OAuth2AuthorizationListener,
    # RsaSha384Signer, post_calendar/week + month, patient_tracker.inc.php,
    # patient_tracker.php) reject chmod with "Read-only file system" — the host
    # files are 644 already, so apache can read them through the mount.
    docker exec openemr chmod 755 /var/www/localhost/htdocs/openemr/library/zoomly
    docker exec openemr chmod 644 /var/www/localhost/htdocs/openemr/library/zoomly/ZoomBridge.php

    docker exec openemr chmod 755 /var/www/localhost/htdocs/openemr/interface/modules/custom_modules/zoom_appointment_listener
    docker exec openemr chmod 644 /var/www/localhost/htdocs/openemr/interface/modules/custom_modules/zoom_appointment_listener/openemr.bootstrap.php
    docker exec openemr chmod 644 /var/www/localhost/htdocs/openemr/interface/modules/custom_modules/zoom_appointment_listener/Bootstrap.php
    docker exec openemr chmod 644 /var/www/localhost/htdocs/openemr/interface/modules/custom_modules/zoom_appointment_listener/AppointmentListener.php
    docker exec openemr chmod 644 /var/www/localhost/htdocs/openemr/interface/modules/custom_modules/zoom_appointment_listener/DialogCloseListener.php
fi

echo "Waiting for module init to complete..."
docker wait zoomly-module-init

echo "Running database migrations..."
docker exec zoom-bridge uv run alembic upgrade head

echo "Dev stack ready."
