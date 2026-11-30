#!/bin/sh
# Starts the app and opens it in your browser. Press Ctrl+C to stop it.
cd "$(dirname "$0")" || exit 1
if ! command -v npm >/dev/null 2>&1; then
  echo "Node.js is not installed. Get the LTS version from https://nodejs.org, then run ./setup.sh."
  exit 1
fi
[ -d node_modules ] || { echo "First run: setting up..."; npm install || exit 1; }
exec npm run dev -- --open
