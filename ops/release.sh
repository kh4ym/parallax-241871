#!/usr/bin/env bash
# Promote one immutable image, or return to the previous one.
# IMAGE=<repo@sha256:...> RELEASE_DIR=<private dir with .env> EXPECT=<commit> bash ops/release.sh
set -euo pipefail
: "${IMAGE:?provide an immutable image reference}"
: "${RELEASE_DIR:?private path on release host}"
case "$IMAGE" in *@sha256:*) ;; *) echo "IMAGE must be a digest"; exit 2;; esac
ENV_FILE="$RELEASE_DIR/.env"
set -a; . "$ENV_FILE"; set +a
URL="http://127.0.0.1:${EDGE_PORT:-18080}"
previous=$(cat "$RELEASE_DIR/active" 2>/dev/null || true)
compose() { docker compose --env-file "$ENV_FILE" -p "${PROJECT:?}" "$@"; }
launch() {
  export IMAGE="$1"
  # The migrate service is the controlled database step; replicas wait for it.
  compose up -d --no-build --wait --wait-timeout "${WAIT:-60}" db cache east west edge || return 1
  local found
  found=$(curl -fsS --retry 5 --retry-connrefused "$URL/health") || return 1
  echo "health: $found"
  if [ -n "${2:-}" ] && ! grep -q "\"release\":\"$2\"" <<<"$found"; then echo "unexpected release"; return 1; fi
  BASE_URL="$URL" node scripts/rehearsal.cjs || return 1
}
docker pull -q "$IMAGE"
if launch "$IMAGE" "${EXPECT:-}"; then
  printf '%s\n' "$IMAGE" > "$RELEASE_DIR/active"
  echo "released $IMAGE"
else
  echo "release failed: $IMAGE"
  compose logs --tail 3 east || true
  if [ -n "$previous" ]; then launch "$previous" && echo "restored $previous"; fi
  exit 1
fi
