#!/usr/bin/env bash
# Surplus with Docker on your own PC.
#   ./surplus-docker.sh          set up (first time) or update, then start
#   ./surplus-docker.sh link     show your website links
#   ./surplus-docker.sh logs     follow the logs (Ctrl+C to stop)
#   ./surplus-docker.sh stop     stop it      ./surplus-docker.sh start    start it again
#   ./surplus-docker.sh setup    change the Discord token / server id
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
say() { printf '\n\033[1m%s\033[0m\n' "$*"; }

command -v docker >/dev/null || { echo "Docker isn't installed. Arch/CachyOS: sudo pacman -S --needed docker docker-compose docker-buildx && sudo systemctl enable --now docker"; exit 1; }
if ! docker info >/dev/null 2>&1; then
  echo "Can't talk to Docker. Is it running?  sudo systemctl enable --now docker"
  echo "If it is, add yourself to the docker group, then log out and in:  sudo usermod -aG docker \$USER"
  exit 1
fi
DC="docker compose"; $DC version >/dev/null 2>&1 || DC="docker-compose"

# Values compose needs from this PC: your user id, data folder, home-network address.
# SURPLUS_DATA / SURPLUS_PORT can be set once in .env (e.g. SURPLUS_DATA=/media/you/Drive/SurplusData).
envval() { [[ -f .env ]] && sed -n "s/^$1=//p" .env | tail -1 | sed 's/^["'\'']//; s/["'\'']$//' || true; }
SURPLUS_DATA="${SURPLUS_DATA:-$(envval SURPLUS_DATA)}"
SURPLUS_PORT="${SURPLUS_PORT:-$(envval SURPLUS_PORT)}"
[[ -n "$SURPLUS_PORT" ]] && export SURPLUS_PORT

# Run with sudo? Still use your own user id and home folder, not root's.
OWNER="${SUDO_USER:-$(id -un)}"
OWNER_HOME="$(getent passwd "$OWNER" | cut -d: -f6)"; OWNER_HOME="${OWNER_HOME:-$HOME}"
export SURPLUS_UID="$(id -u "$OWNER")" SURPLUS_GID="$(id -g "$OWNER")" HOME="$OWNER_HOME"
export SURPLUS_DATA="${SURPLUS_DATA:-$OWNER_HOME/SurplusData}"
PORT="${SURPLUS_PORT:-8787}"
IP="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src"){print $(i+1); exit}}')" || true
export LAN_URL="${IP:+http://$IP:$PORT}"

setup() {
  say "Discord details (saved only on this PC, in $(pwd)/.env)"
  $DC build
  touch .env && chmod 600 .env && chown "$SURPLUS_UID:$SURPLUS_GID" .env 2>/dev/null || true
  docker run --rm -it --user "$SURPLUS_UID:$SURPLUS_GID" -v "$(pwd):/out" surplus:local node setup.js --out /out/.env
  chmod 600 .env
}

links() {
  local key
  key="$($DC logs --no-log-prefix surplus 2>/dev/null | grep -o 'key=[^ #]*' | tail -1 || true)"
  if [[ -z "$key" ]]; then echo "No link yet; give it a few seconds, then: ./surplus-docker.sh link"; return; fi
  echo "  Website on this PC:   http://localhost:$PORT/?$key"
  [[ -n "$LAN_URL" ]] && echo "  Phones on your Wi-Fi: $LAN_URL/?$key"
  echo "  Your data:            $SURPLUS_DATA"
}

case "${1:-up}" in
  up)
    # A data folder on another drive: make sure that drive is really mounted.
    parent="$(dirname "$SURPLUS_DATA")"
    if [[ "$SURPLUS_DATA" == /media/* || "$SURPLUS_DATA" == /mnt/* || "$SURPLUS_DATA" == /run/media/* ]] && [[ ! -d "$SURPLUS_DATA" ]] && ! mountpoint -q "$parent" && ! findmnt -T "$parent" -n -o TARGET 2>/dev/null | grep -qv '^/$'; then
      echo "$parent doesn't look mounted. Mount the drive first, then run this again."; exit 1
    fi
    mkdir -p "$SURPLUS_DATA"
    chown "$SURPLUS_UID:$SURPLUS_GID" "$SURPLUS_DATA" 2>/dev/null || true
    [[ -s .env ]] && grep -q '^DISCORD_TOKEN=.' .env || setup
    say "Building and starting…"
    $DC up -d --build --remove-orphans
    docker image prune -f >/dev/null 2>&1 || true
    for _ in $(seq 1 30); do $DC logs --no-log-prefix surplus 2>/dev/null | grep -q 'key=' && break; sleep 1; done
    say "Surplus is running in Docker. It restarts by itself after a reboot."
    links
    ;;
  setup) setup; $DC up -d ;;
  link|links) links ;;
  logs) $DC logs -f --tail 100 surplus ;;
  stop) $DC stop ;;
  start) $DC up -d ;;
  restart) $DC restart ;;
  *) sed -n '2,8p' "$0"; exit 1 ;;
esac
