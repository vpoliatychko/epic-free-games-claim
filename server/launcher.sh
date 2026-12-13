#!/bin/sh
# Run on the Docker host. Arguments are trusted Compose CLI flags, never
# received from the bot. No container has access to the Docker daemon.
set -eu
stack() { docker compose "$@"; }
services=$(stack "$@" --profile workers config --services)
while :; do
  stack "$@" exec -T claimer sh -c '
    while :; do
      for marker in /tmp/wake-*; do
        [ -f "$marker" ] || continue
        printf "%s\n" "${marker##*-}"
      done
      sleep 1
    done
  ' | while IFS= read -r slot; do
    case "$slot" in
      [1-9]|[1-9][0-9]|100) ;;
      *) continue ;;
    esac
    printf "%s\n" "$services" | grep -Fxq "worker$slot" || continue
    stack "$@" --profile workers up -d --no-build --no-deps --pull never "worker$slot" </dev/null || echo "Cannot start worker$slot" >&2
  done
  sleep 2
done
