#!/bin/sh
cd "$(dirname "$0")"
if [ ! -d node_modules/express ]; then
  echo "Installing for the first time, please wait..."
  npm install --omit=dev || { echo "Install failed"; exit 1; }
fi
node server/index.js
