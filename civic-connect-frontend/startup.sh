#!/usr/bin/env bash
set -euo pipefail

# Oryx normally builds during deployment. If it did not, build once here so
# `next start` always has a production build available.
if [ ! -f ".next/BUILD_ID" ]; then
  npm install --include=dev
  npm run build
fi

exec npm start
