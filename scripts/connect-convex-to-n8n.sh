#!/usr/bin/env bash
# Gives Convex the same two HMAC secrets as n8n/.env, plus the public n8n webhook URL.
# Usage: ./scripts/connect-convex-to-n8n.sh https://<your-tunnel>.trycloudflare.com
set -euo pipefail
cd "$(dirname "$0")/.."
[ $# -eq 1 ] || { echo "usage: $0 https://<public-n8n-url>"; exit 1; }
get() { grep "^$1=" n8n/.env | cut -d= -f2-; }
npx convex env set CONVEX_TO_N8N_SECRET "$(get CONVEX_TO_N8N_SECRET)" >/dev/null
npx convex env set N8N_TO_CONVEX_SECRET "$(get N8N_TO_CONVEX_SECRET)" >/dev/null
npx convex env set N8N_REQUEST_WEBHOOK_URL "${1%/}/webhook/lendloop-request-event" >/dev/null
echo "Convex now signs webhooks to ${1%/}/webhook/lendloop-request-event and accepts n8n's signed calls."
