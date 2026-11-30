#!/usr/bin/env bash
# Run on the droplet, from an extracted release directory.
set -euo pipefail
stage="${1:?staging or production}"; release="${2:?release SHA}"
[[ "$stage" =~ ^(staging|production)$ ]] || exit 2
[[ "$release" =~ ^[a-f0-9]{40}$ ]] || exit 2
port=3081
[[ "$stage" == production ]] && port=3080
name="bnmc-$stage"; image="bnmc-nearby:$release"; env_file="/opt/bnmc/$stage.env"
test -f "$env_file"
docker build --platform linux/amd64 -t "$image" .
# Check the candidate before replacing the running release.
candidate="$name-candidate"
if docker inspect "$candidate" >/dev/null 2>&1; then docker rm -f "$candidate"; fi
docker run -d --name "$candidate" --env-file "$env_file" -e NOTIFIER_KEY= "$image"
healthy=false
for attempt in $(seq 1 30); do
  if [[ "$(docker inspect --format '{{.State.Health.Status}}' "$candidate")" == healthy ]]; then healthy=true; break; fi
  sleep 2
done
if [[ "$healthy" == true ]]; then
  if ! docker exec -i "$candidate" node --input-type=module < scripts/preflight-community.mjs; then
    docker rm -f "$candidate"
    echo 'Database preflight failed. Apply migrations 009 and 010 before this release.'
    exit 1
  fi
fi
docker rm -f "$candidate"
[[ "$healthy" == true ]] || { echo 'Candidate health check failed; existing release preserved.'; exit 1; }
previous=''; backup="$name-previous-$(date +%s)-$$"
if docker inspect "$name" >/dev/null 2>&1; then previous="$(docker inspect --format '{{.Config.Image}}' "$name")"; docker stop "$name"; docker rename "$name" "$backup"; fi
if docker run -d --name "$name" --restart unless-stopped --env-file "$env_file" -p "127.0.0.1:$port:3080" "$image" && curl --retry 10 --retry-all-errors --retry-connrefused --retry-delay 2 --fail "http://127.0.0.1:$port/health"; then
  printf '%s\n' "$release" > "/opt/bnmc/$stage-release"
  echo "Deployed $stage release $release"
else
  docker rm -f "$name" || true
  if [[ -n "$previous" ]]; then docker rename "$backup" "$name"; docker start "$name"; fi
  echo 'Release failed; prior container restored when available.'
  exit 1
fi
