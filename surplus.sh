#!/usr/bin/env sh
# Surplus in its own window. Uses the running Surplus server if there is one; otherwise starts one and stops
# it when the window closes.
ROOT="$(cd "$(dirname "$0")" && pwd)"
PY=python3
[ -x "$ROOT/.venv/bin/python" ] && PY="$ROOT/.venv/bin/python"
exec "$PY" "$ROOT/app/window.py" "$@"
