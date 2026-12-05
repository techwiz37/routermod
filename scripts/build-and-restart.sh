#!/bin/bash
# Build the project and restart it without disconnecting API users.
#
# The app runs on a blue/green pair behind the stable gateway on the public
# port, so a plain `pm2 restart routermod` would kill in-flight requests (and
# `routermod` no longer exists as an app name). scripts/deploy.mjs builds into
# the idle slot, health-checks it, then switches the gateway and retires the
# old slot after it drains.
set -e

cd "$(dirname "$0")/.."

echo "🔨 Building into the idle slot..."
node scripts/deploy.mjs

echo ""
echo "✅ Done! Public port stayed up during the deploy."
pm2 list
