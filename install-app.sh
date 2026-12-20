#!/usr/bin/env bash
# Add Surplus to Linux like any other app (KDE, GNOME, ...), for the current user: in the app menu with its
# icon (search for it, pin it to the taskbar), and `surplus` in the terminal. Run it again after moving the folder.
#   ./install-app.sh            add or update
#   ./install-app.sh --remove   take it away again (your data stays)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
APP=surplus
DESKTOP="$HOME/.local/share/applications/$APP.desktop"
ICON="$HOME/.local/share/icons/hicolor/scalable/apps/$APP.svg"
BIN="$HOME/.local/bin/$APP"

refresh() {
  update-desktop-database "$(dirname "$DESKTOP")" 2>/dev/null || true
  gtk-update-icon-cache -q "$HOME/.local/share/icons/hicolor" 2>/dev/null || true
  command -v kbuildsycoca6 >/dev/null && kbuildsycoca6 --noincremental >/dev/null 2>&1 || true   # KDE's app menu
}

if [[ "${1:-}" == "--remove" ]]; then
  rm -f "$DESKTOP" "$ICON"
  grep -qs "Surplus launcher" "$BIN" && rm -f "$BIN"
  refresh
  echo "Removed Surplus from the app menu. Window settings: ~/.config/devyaegis/$APP.conf, ~/.local/share/$APP"
  exit 0
fi

# The window is Qt's web view (PySide6 + Qt WebEngine)
need=()
python3 -c "import PySide6.QtWebEngineWidgets" 2>/dev/null || need+=(pyside6 qt6-webengine)
if (( ${#need[@]} )); then
  if command -v pacman >/dev/null; then
    echo "Installing ${need[*]}..."
    sudo pacman -S --needed --noconfirm "${need[@]}"
  else
    echo "Install these first with your package manager: ${need[*]}"; exit 1
  fi
fi

chmod +x "$ROOT/surplus.sh"
mkdir -p "$(dirname "$DESKTOP")" "$(dirname "$ICON")" "$(dirname "$BIN")"
cp "$ROOT/app/icon.svg" "$ICON"
printf '#!/usr/bin/env sh\n# Surplus launcher (made by install-app.sh)\nexec sh "%s/surplus.sh" "$@"\n' "$ROOT" > "$BIN"
chmod +x "$BIN"
cat > "$DESKTOP" <<DESK
[Desktop Entry]
Type=Application
Name=Surplus
GenericName=Money planner
Comment=Household budget, tax and savings planner
Exec=sh "$ROOT/surplus.sh"
Icon=$APP
Terminal=false
Categories=Office;Finance;
StartupWMClass=$APP
StartupNotify=true
Keywords=money;budget;finance;tax;savings;surplus;
DESK
chmod +x "$DESKTOP"
refresh
echo "Ready: Surplus is in your app menu, and surplus works in the terminal."
case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) echo "Add ~/.local/bin to your PATH for the terminal command." ;; esac
echo "The window uses surplus.service when it is running (bot/install-linux.sh), so the Discord bot and"
echo "your data stay the same; otherwise it starts the server while the window is open."
