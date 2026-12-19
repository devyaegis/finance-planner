#!/bin/bash
# Double-click to start Surplus: the Discord bot and your website, with data on this computer.
cd "$(dirname "$0")/bot" || exit 1
if ! command -v node >/dev/null; then echo "Node.js is not installed. Get the LTS version from https://nodejs.org and run this again."; read -r -p "Press Enter to close"; exit 1; fi
[ -d node_modules ] || { echo "Installing, first run only..."; npm ci --omit=dev || { read -r -p "Press Enter to close"; exit 1; }; }
[ -f .env ] || node setup.js || { read -r -p "Press Enter to close"; exit 1; }
OPEN_BROWSER=1 node index.js
read -r -p "Surplus stopped. Press Enter to close"
