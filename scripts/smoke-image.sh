#!/usr/bin/env bash
# Start a built container image and check that it serves: the health check
# answers, the client is served, and a fresh instance starts LOCKED (setup mode)
# rather than open. Run by the release workflow BEFORE the image is pushed, so a
# tag that builds but does not start never reaches the registry.
#
#   bash scripts/smoke-image.sh <image:tag>
set -euo pipefail

IMAGE="${1:?usage: smoke-image.sh <image:tag>}"
NAME="rs-smoke-$$"
PORT=3001

cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; }
trap cleanup EXIT

docker run -d --name "$NAME" -p "127.0.0.1:${PORT}:3001" "$IMAGE" >/dev/null

fail() {
  echo "::error::$1"
  echo '--- container log ---'
  docker logs "$NAME" 2>&1 || true
  exit 1
}

up=""
for _ in $(seq 1 60); do
  if curl -fsS "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then up=1; break; fi
  if [ "$(docker inspect -f '{{.State.Running}}' "$NAME")" != "true" ]; then fail "the container exited before answering"; fi
  sleep 1
done
[ -n "$up" ] || fail "the container never answered /api/health"

curl -fsS "http://127.0.0.1:${PORT}/" | grep -q '<div id="root">' || fail "GET / did not serve the client"
curl -fsS "http://127.0.0.1:${PORT}/api/auth/status" | grep -q '"mode":"setup"' \
  || fail "a fresh instance must start locked (setup mode)"

echo "[smoke-image] OK — $IMAGE started, served the client, locked until its owner exists"
