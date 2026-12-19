#!/usr/bin/env bash
# Install (or update) Surplus as a background service on Linux (Arch, CachyOS, any
# systemd distro). Safe to run again after `git pull`: it reinstalls packages if
# needed and restarts the service. Your data stays in ~/SurplusData.
#
#   ./install-linux.sh             install / update and start
#   ./install-linux.sh --uninstall stop and remove the service (keeps your data)
set -euo pipefail

BOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
UNIT="$UNIT_DIR/surplus.service"
say() { printf '\n\033[1m%s\033[0m\n' "$*"; }

if [[ "${1:-}" == "--uninstall" ]]; then
  systemctl --user disable --now surplus.service 2>/dev/null || true
  rm -f "$UNIT"
  systemctl --user daemon-reload
  say "Surplus service removed. Your data is still in ~/SurplusData."
  exit 0
fi

# 1. Node.js 20.12 or newer
if ! command -v node >/dev/null; then
  echo "Node.js isn't installed. On Arch/CachyOS: sudo pacman -S --needed nodejs npm"; exit 1
fi
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if (( NODE_MAJOR < 20 )); then echo "Node.js $(node -v) is too old; update it: sudo pacman -Syu nodejs npm"; exit 1; fi
NODE_BIN="$(command -v node)"

# 2. Packages (again only when package-lock.json changed)
cd "$BOT_DIR"
STAMP="node_modules/.installed-lock"
if [[ ! -f "$STAMP" ]] || ! cmp -s package-lock.json "$STAMP"; then
  say "Installing packages (a minute the first time)…"
  npm ci --omit=dev --no-audit --no-fund
  cp package-lock.json "$STAMP"
fi

# 3. Discord details, once (saved in bot/.env, readable only by you)
if [[ ! -f .env ]]; then
  say "Discord details"
  node setup.js
fi
chmod 600 .env

# 4. A systemd user service: starts at boot, restarts if it crashes
mkdir -p "$UNIT_DIR"
cat > "$UNIT" <<EOF
[Unit]
Description=Surplus finance planner (Discord bot + website)
After=network.target

[Service]
WorkingDirectory=$BOT_DIR
ExecStart=$NODE_BIN index.js
Restart=on-failure
RestartSec=10
Environment=NODE_ENV=production

[Install]
WantedBy=default.target
EOF
systemctl --user daemon-reload
systemctl --user enable surplus.service >/dev/null
systemctl --user restart surplus.service

# Keep it running when you're logged out, and start it at boot before you log in.
if [[ "$(loginctl show-user "$USER" -p Linger --value 2>/dev/null)" != "yes" ]]; then
  loginctl enable-linger "$USER" 2>/dev/null || sudo loginctl enable-linger "$USER" || echo "(Couldn't enable start-at-boot; it will start when you log in.)"
fi

# 5. Show the private link
say "Starting…"
for _ in $(seq 1 20); do
  LINK="$(journalctl --user -u surplus.service --since '-2min' --no-pager -o cat 2>/dev/null | grep -o 'http://localhost:[0-9]*/?key=[^ ]*' | tail -1 || true)"
  [[ -n "$LINK" ]] && break
  sleep 1
done
if [[ -n "${LINK:-}" ]]; then
  say "Surplus is running in the background."
  echo "  Website on this PC:  $LINK"
  LAN="$(journalctl --user -u surplus.service --since '-2min' --no-pager -o cat | grep -o 'http://[0-9.]*:[0-9]*/?key=[^ ]*' | grep -v localhost | tail -1 || true)"
  [[ -n "$LAN" ]] && echo "  Phones on your Wi-Fi: $LAN"
  echo "  Your data:           ~/SurplusData/store.json"
  echo "  Logs:                journalctl --user -u surplus -f"
  command -v xdg-open >/dev/null && xdg-open "$LINK" >/dev/null 2>&1 || true
else
  say "It didn't report in yet. See what it says with: journalctl --user -u surplus -n 50"
fi
