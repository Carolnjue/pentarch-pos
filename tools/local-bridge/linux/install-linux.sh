#!/usr/bin/env bash
# Pentarch Local Bridge — Linux installer (systemd). Run: sudo bash install-linux.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
command -v node >/dev/null || { echo "Install Node.js 18 or newer first (e.g. sudo apt install nodejs)"; exit 1; }
major="$(node -v | sed 's/^v//; s/\..*//')"
[ "$major" -ge 18 ] || { echo "Node.js $(node -v) is too old: install 18 or newer"; exit 1; }
install -d /opt/pentarch/local-bridge
install -m 0644 "$here/../bridge.mjs" /opt/pentarch/local-bridge/bridge.mjs
install -m 0644 "$here/pentarch-bridge.service" /etc/systemd/system/pentarch-bridge.service
systemctl daemon-reload
systemctl enable --now pentarch-bridge.service
sleep 2
curl -fsS http://127.0.0.1:9101/health && echo && echo "Pentarch Local Bridge is running."
