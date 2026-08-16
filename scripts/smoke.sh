#!/usr/bin/env bash
#
# Stands the three production images up together and tests the seams.
#
# ── Why a script and not just `docker compose up` ────────────────────────────
#
# Secrets. Under NODE_ENV=production the API refuses to start on a secret
# containing "dev-only" or "change-me", so the harness needs real ones — and
# real ones must not end up in a file, a shell history or a commit. These are
# generated per run, exist only as environment variables of this process, and
# die with it.
#
#   scripts/smoke.sh up      build nothing, start everything, wait for health
#   scripts/smoke.sh test    run the seam assertions against a running stack
#   scripts/smoke.sh down    stop and delete the volume
#
# The images must already exist. Build them first:
#
#   docker build -f apps/api/Dockerfile -t kudora-api:test .
#   docker build -f apps/api/Dockerfile --target migrate -t kudora-migrate:test .
#   docker build -f apps/web/Dockerfile -t kudora-web:test .
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMPOSE=(docker compose -f "$ROOT/docker-compose.prod.yml")
BASE="http://localhost:8080"

# 48 bytes of CSPRNG, well over the 32-character floor, and containing none of
# the placeholder markers the production guard rejects.
export SMOKE_PG_PASSWORD="${SMOKE_PG_PASSWORD:-$(openssl rand -hex 24)}"
export SMOKE_JWT_ACCESS_SECRET="${SMOKE_JWT_ACCESS_SECRET:-$(openssl rand -base64 48)}"
export SMOKE_JWT_REFRESH_SECRET="${SMOKE_JWT_REFRESH_SECRET:-$(openssl rand -base64 48)}"
export SMOKE_CSRF_SECRET="${SMOKE_CSRF_SECRET:-$(openssl rand -base64 48)}"

pass=0
fail=0

check() {
  local label="$1" expected="$2" actual="$3"
  if [[ "$actual" == "$expected" ]]; then
    printf '  \033[32m✓\033[0m %-52s %s\n' "$label" "$actual"
    pass=$((pass + 1))
  else
    printf '  \033[31m✗\033[0m %-52s expected %s, got %s\n' "$label" "$expected" "$actual"
    fail=$((fail + 1))
  fi
}

status() { curl -s -o /dev/null -w '%{http_code}' "$BASE$1"; }

case "${1:-}" in
  up)
    "${COMPOSE[@]}" up -d --wait
    echo
    echo "Stack up. nginx on $BASE — the API is deliberately unreachable from here."
    ;;

  test)
    echo
    echo "Seam assertions — every one of these travels through nginx."
    echo

    # ── The seam the review caught by reading ─────────────────────────────────
    # `proxy_pass` with a trailing slash rewrote /api/v1/... to /v1/..., which
    # the API 404s. A 401 here means the request reached the API and was
    # rejected on AUTHENTICATION, which is the whole point: 404 would mean it
    # never arrived.
    check "GET /api/v1/users reaches the API (401, not 404)" 401 "$(status /api/v1/users)"
    check "GET /api/v1/leaderboard reaches the API" 401 "$(status /api/v1/leaderboard)"

    # ── The SPA fallback must not swallow the API ────────────────────────────
    # `try_files ... /index.html` catches every unmatched path. If the /api/
    # location ever stopped matching, an unauthenticated API call would return
    # 200 and an HTML document, and the client would report a JSON parse error
    # from a screen that looked fine.
    local_ct=$(curl -s -o /dev/null -w '%{content_type}' "$BASE/api/v1/users")
    check "…and answers JSON, not the SPA shell" "application/json; charset=utf-8" "$local_ct"

    # ── Static serving ───────────────────────────────────────────────────────
    check "GET / serves the app shell" 200 "$(status /)"
    check "an unknown client route falls back to the SPA" 200 "$(status /app/some/deep/route)"
    check "nginx's own health endpoint" 200 "$(status /healthz)"
    check "a missing asset 404s rather than falling back" 404 "$(status /assets/nope.js)"

    # ── The brand assets the footer and manifest depend on ───────────────────
    check "the company lockup is served" 200 "$(status /brand/tejarat-shayan-logo.png)"
    check "the PWA manifest is served" 200 "$(status /manifest.webmanifest)"

    # ── Production posture, through the proxy ────────────────────────────────
    # SWAGGER_ENABLED=false. A 200 here would mean the whole API surface is
    # published to anybody who can reach the site.
    check "/api/docs is NOT served in production" 404 "$(status /api/docs)"

    # index.html must never be cached: it names the hashed bundles, and a stale
    # copy pins a browser to a deployment that no longer exists.
    cache=$(curl -s -o /dev/null -D - "$BASE/index.html" | tr -d '\r' | awk -F': ' 'tolower($1)=="cache-control"{print $2}')
    check "index.html is not cacheable" "no-store, must-revalidate" "$cache"

    echo
    if [[ $fail -eq 0 ]]; then
      printf '\033[32m%d passed\033[0m — the seams hold.\n' "$pass"
    else
      printf '\033[31m%d failed\033[0m, %d passed.\n' "$fail" "$pass"
      exit 1
    fi
    ;;

  down)
    "${COMPOSE[@]}" down -v
    ;;

  *)
    sed -n '2,25p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
    exit 1
    ;;
esac
