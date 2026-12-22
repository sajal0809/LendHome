#!/usr/bin/env bash
# Imports the LendLoop workflows into the running n8n container and publishes (activates) them.
# Run after `docker compose up -d`. Safe to re-run: imports keep the same workflow ids.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "Waiting for n8n to be ready..."
until curl -sf http://localhost:5678/healthz >/dev/null; do sleep 2; done

docker compose exec -T n8n n8n import:workflow --separate --input=/workflows
# The error workflow must be published too: n8n 2.x refuses to run an unpublished error workflow.
for id in LendLoopErrorWf1 LendLoopNotifyWf1 LendLoopRemindWf1; do
  docker compose exec -T n8n n8n publish:workflow --id="$id"
done
docker compose restart n8n >/dev/null
echo "Done. Open http://localhost:5678 to see the three LendLoop workflows."
