"""Surplus as a desktop app: its own window, icon and taskbar button, no browser needed.

    python app/window.py

Uses the Surplus server if one is already running on port 8787 (for example surplus.service from
bot/install-linux.sh) and leaves it running. Otherwise it starts bot/index.js itself and stops it when the
window closes. It signs in with the household key from the data file, so your real data opens straight away.
Without Node or the bot's packages it opens the plain web app, which keeps its data in the window only.
Only one copy runs: opening it again brings the window forward. The window remembers its size, place and zoom.
F5 / Ctrl+R reloads, Alt+Left / Alt+Right go back and forward, Ctrl+= / Ctrl+- / Ctrl+0 zoom.
"""
from __future__ import annotations

import json
import os
import shutil
import socket
import subprocess
import sys
import time
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
BOT = os.path.join(REPO, "bot")
ICON = os.path.join(HERE, "icon.svg")
NAME = "Surplus"
APP = "surplus"                  # desktop file name, StartupWMClass and settings key
APP_ID = "Devyaegis.Surplus"     # Windows taskbar identity (the Start menu shortcut carries the same one)
PORT = int(os.environ.get("PORT") or 8787)


def is_surplus(base: str) -> bool:
    try:
        with urllib.request.urlopen(base + "api/health", timeout=1.5) as r:
            return json.loads(r.read(200) or b"{}").get("ok") is True
    except Exception:  # noqa: BLE001
        return False


def port_free(port: int) -> bool:
    with socket.socket() as s:
        try:
            s.bind(("127.0.0.1", port))
            return True
        except OSError:
            return False


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def env_file_value(name: str) -> str | None:
    """A value from bot/.env, which the bot loads too."""
    try:
        with open(os.path.join(BOT, ".env"), encoding="utf-8") as f:
            for line in f:
                k, _, v = line.strip().partition("=")
                if k.strip() == name and v.strip():
                    return v.strip().strip('"').strip("'")
    except OSError:
        pass
    return None


def service_value(name: str) -> str | None:
    """A value from surplus.service's environment (its systemd drop-ins included), on Linux."""
    if not shutil.which("systemctl"):
        return None
    try:
        out = subprocess.run(["systemctl", "--user", "show", "surplus.service", "-p", "Environment", "--value"],
                             capture_output=True, text=True, timeout=3).stdout
    except Exception:  # noqa: BLE001
        return None
    for part in out.split():
        k, _, v = part.partition("=")
        if k == name and v:
            return v
    return None


def data_file() -> str:
    """Where the bot keeps its data: the same rules as bot/lib/storage.js."""
    value = os.environ.get("DATA_FILE") or service_value("DATA_FILE") or env_file_value("DATA_FILE")
    if value:
        return os.path.normpath(os.path.join(BOT, os.path.expanduser(value)))
    if os.environ.get("RENDER") and os.path.isdir("/data"):
        return "/data/store.json"
    return os.path.join(os.path.expanduser("~"), "SurplusData", "store.json")


def household_key() -> str | None:
    key = os.environ.get("APP_KEY") or service_value("APP_KEY") or env_file_value("APP_KEY")
    if key:
        return key
    try:
        with open(data_file(), encoding="utf-8") as f:
            return (json.load(f).get("meta") or {}).get("appKey")
    except (OSError, ValueError):
        return None


def page(title: str, text: str) -> str:
    return ("<!doctype html><meta charset=utf-8><body style='margin:0;height:100vh;display:grid;place-items:center;"
            "background:#f6f7f9;color:#5b6472;font:15px system-ui,sans-serif'><div style='max-width:460px;"
            f"text-align:center'><p style='color:#14171c;font:600 22px Georgia,serif;margin:0 0 8px'>{title}</p>"
            f"<p style='margin:0;line-height:1.5'>{text}</p></div>"
            "<style>@media (prefers-color-scheme:dark){body{background:#0f1218!important;color:#949dab!important}"
            "p:first-child{color:#e8ebf0!important}}</style>")


def main() -> int:
    if sys.platform == "win32":                       # its own taskbar button and icon, not Python's
        try:
            import ctypes
            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(APP_ID)
        except Exception:  # noqa: BLE001
            pass
    from PySide6.QtCore import QSettings, QTimer, QUrl
    from PySide6.QtGui import QDesktopServices, QIcon, QKeySequence, QShortcut
    from PySide6.QtNetwork import QLocalServer, QLocalSocket
    from PySide6.QtWebEngineCore import QWebEnginePage, QWebEngineProfile
    from PySide6.QtWebEngineWidgets import QWebEngineView
    from PySide6.QtWidgets import QApplication, QMainWindow

    app = QApplication([sys.argv[0], "-name", APP])  # -name: the X11 window class, matched to the .desktop entry
    app.setApplicationName(APP)
    app.setDesktopFileName(APP)                       # Wayland app id, matched to surplus.desktop
    app.setWindowIcon(QIcon(ICON))

    # one copy only: a second launch asks the first to come forward
    ipc_name = f"{APP}-{os.environ.get('USER') or os.environ.get('USERNAME') or 'user'}"
    probe = QLocalSocket()
    probe.connectToServer(ipc_name)
    if probe.waitForConnected(500):
        probe.write(b"open")
        probe.waitForBytesWritten(1000)
        probe.disconnectFromServer()
        return 0
    QLocalServer.removeServer(ipc_name)               # a stale socket left by a crash
    ipc = QLocalServer()
    ipc.listen(ipc_name)

    settings = QSettings("devyaegis", APP)
    win = QMainWindow()
    win.setWindowTitle(NAME)
    win.setWindowIcon(QIcon(ICON))
    view = QWebEngineView(win)
    win.setCentralWidget(view)
    if not win.restoreGeometry(settings.value("window") or b""):
        win.resize(1320, 900)
    view.setZoomFactor(float(settings.value("zoom", 1.0)))

    profile = QWebEngineProfile(APP, app)             # keeps the sign-in cookie and the web app's own storage
    store = os.path.join(os.environ.get("LOCALAPPDATA") or os.path.expanduser("~/.local/share"), APP, "webview")
    profile.setPersistentStoragePath(store)
    profile.setCachePath(os.path.join(store, "cache"))
    os.makedirs(store, exist_ok=True)
    log = open(os.path.join(os.path.dirname(store), "server.log"), "w", encoding="utf-8")   # the bot's output

    state = {"proc": None, "base": f"http://localhost:{PORT}/"}

    def ours(u: QUrl) -> bool:
        if u.scheme() == "file":
            return True
        home = QUrl(state["base"])
        return u.host() == home.host() and u.port() == home.port()

    class Page(QWebEnginePage):
        def acceptNavigationRequest(self, u, kind, main_frame):        # noqa: N802 (Qt's name)
            if main_frame and u.scheme() in ("http", "https") and not ours(u):
                QDesktopServices.openUrl(u)            # sources and help links: the normal browser
                return False
            return super().acceptNavigationRequest(u, kind, main_frame)

        def createWindow(self, _kind):                 # noqa: N802  target=_blank: the normal browser
            return Outside(self.profile(), self)

    class Outside(QWebEnginePage):
        def acceptNavigationRequest(self, u, kind, main_frame):        # noqa: N802
            QDesktopServices.openUrl(u)
            self.deleteLater()
            return False

    view.setPage(Page(profile, view))
    view.titleChanged.connect(lambda t: win.setWindowTitle(t if t and NAME in t else NAME))

    def stop_server():
        proc = state["proc"]
        state["proc"] = None
        if proc and proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(5)
            except subprocess.TimeoutExpired:
                proc.kill()

    def set_zoom(z: float):
        z = min(max(round(z, 2), 0.5), 2.5)
        view.setZoomFactor(z)
        settings.setValue("zoom", z)

    def bring_forward():
        conn = ipc.nextPendingConnection()
        if conn:
            conn.close()
        if win.isMinimized():
            win.showNormal()
        win.show()
        win.raise_()
        win.activateWindow()

    ipc.newConnection.connect(bring_forward)
    for keys, act in ((("Ctrl+R", "F5"), view.reload), (("Alt+Left",), view.back), (("Alt+Right",), view.forward),
                      (("Ctrl+=", "Ctrl++"), lambda: set_zoom(view.zoomFactor() + 0.1)),
                      (("Ctrl+-",), lambda: set_zoom(view.zoomFactor() - 0.1)), (("Ctrl+0",), lambda: set_zoom(1.0))):
        for k in keys:
            QShortcut(QKeySequence(k), win, act)

    def closing():
        settings.setValue("window", win.saveGeometry())
        stop_server()

    def open_signed_in():
        key = household_key()
        if key:                                        # the server trades the key for a cookie, then drops it
            view.load(QUrl(state["base"] + "?key=" + urllib.parse.quote(key, safe="")))
        else:
            view.load(QUrl(state["base"]))             # the server's own sign-in page

    def open_offline(why: str):
        view.load(QUrl.fromLocalFile(os.path.join(REPO, "index.html")))
        win.statusBar().showMessage(why + " Data is kept in this window only.", 15000)

    app.aboutToQuit.connect(closing)
    win.show()
    view.setHtml(page("Opening Surplus…", ""))
    app.processEvents()

    node = shutil.which("node")
    if is_surplus(state["base"]):
        open_signed_in()
    elif not node or not os.path.isdir(os.path.join(BOT, "node_modules")):
        open_offline("The Surplus server isn't set up here (see docs/RUN-LOCALLY.md).")
    else:                                              # nothing running yet: start the bot ourselves
        port = PORT if port_free(PORT) else free_port()
        state["base"] = f"http://localhost:{port}/"
        flags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
        env = {**os.environ, "PORT": str(port)}
        env.pop("OPEN_BROWSER", None)
        state["proc"] = subprocess.Popen([node, "index.js"], cwd=BOT, env=env, stdin=subprocess.DEVNULL,
                                         stdout=log, stderr=log, creationflags=flags)
        end = time.time() + 60
        poll = QTimer(win)

        def check():
            if is_surplus(state["base"]):
                poll.stop()
                open_signed_in()
            elif state["proc"] is None or state["proc"].poll() is not None or time.time() > end:
                poll.stop()
                stop_server()
                view.setHtml(page("Surplus didn't start", f"Its output is in <code>{log.name}</code>."))

        poll.timeout.connect(check)
        poll.start(250)

    shot = os.environ.get("SURPLUS_WINDOW_SHOT")       # for checking the window: save what it shows, then close
    if shot:
        view.loadFinished.connect(lambda ok: ok and view.url().scheme() in ("http", "file") and QTimer.singleShot(
            2500, lambda: (win.grab().save(shot), app.quit())))
    try:
        return app.exec()
    finally:
        stop_server()


if __name__ == "__main__":
    sys.exit(main())
