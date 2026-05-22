#!/usr/bin/env bash
set -euo pipefail

compose_file="${COMPOSE_FILE:-docker-compose.yml}"
services=(postgres redis cpa-router app)

cleanup() {
  docker compose -f "$compose_file" down --remove-orphans
}

trap cleanup EXIT

available_services="$(docker compose -f "$compose_file" config --services)"
for service in "${services[@]}"; do
  if ! grep -Fx "$service" <<<"$available_services" >/dev/null; then
    printf 'Missing Compose service: %s\n' "$service" >&2
    exit 1
  fi
done

docker compose -f "$compose_file" up --build --wait "${services[@]}"
docker compose -f "$compose_file" ps "${services[@]}"
