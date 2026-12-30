#!/usr/bin/env bash
# One-time setup of the v2 API on Cloudflare (free). Run from this folder:  bash setup.sh
# Creates the database, applies the schema, deploys, sets the secrets, then copies everything over from the old database.
set -euo pipefail
cd "$(dirname "$0")"
npm ci --silent

if grep -q "REPLACE_AFTER_d1_create" wrangler.toml; then
  echo "▸ Creating the database 'skp'…"
  out=$(npx wrangler d1 create skp 2>&1) || { echo "$out"; exit 1; }
  id=$(echo "$out" | grep -oE '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' | head -1)
  [ -n "$id" ] || { echo "$out"; echo "❌ Couldn't read the new database id — paste it into wrangler.toml by hand"; exit 1; }
  sed -i.bak "s/REPLACE_AFTER_d1_create/$id/" wrangler.toml && rm -f wrangler.toml.bak
  echo "  ✓ database $id"
fi

echo "▸ Creating the tables…";   npx wrangler d1 migrations apply skp --remote
echo "▸ Deploying the API…";     npx wrangler deploy

echo "▸ Your dashboard passcode (hidden as you type):"
for s in ADMIN_PASSCODE; do
  read -r -s -p "  $s: " val; echo
  [ -n "$val" ] && printf '%s' "$val" | npx wrangler secret put "$s" >/dev/null && echo "    ✓ $s set" || echo "    – $s skipped"
done

URL="https://skp-api.shubhkaprateek.workers.dev"
read -r -s -p "▸ Your dashboard passcode (to copy the data): " PASS; echo
echo "▸ Dry run…";  curl -fsS -X POST "$URL/api/v1/migrate-legacy?dry=1" -H "X-Passcode: $PASS" | head -c 2000; echo
read -r -p "▸ Copy everything from the old database now? (empties v2 first) [y/N] " a
if [[ "$a" =~ ^[yY] ]]; then curl -fsS -X POST "$URL/api/v1/migrate-legacy" -H "X-Passcode: $PASS"; echo; echo "✅ Copied. Next: make ship m=\"Switch to v2\""; fi
