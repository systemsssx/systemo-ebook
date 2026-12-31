# -*- coding: utf-8 -*-
"""
daemon_hidden.pyw — EasyPub 手机服务器版零黑框静默后台守护进程（通用开源版）

职责：
  1. Windows 内核命名互斥锁保证单实例运行，零黑框、零窗口闪烁；
  2. 静默拉起并守护 `node server.js`（异常退出自动重启）；
  3. 可选 Cloudflare Tunnel 守护：如果在同目录 .env 中配置了
     `CLOUDFLARED_TOKEN`（Zero Trust 网页面板方式）或 `CLOUDFLARED_CONFIG`（本地 yml 方式），
     会自动一并静默拉起 cloudflared 内网穿透隧道。
"""

from __future__ import annotations

import ctypes
import os
import shutil
import signal
import subprocess
import time
import urllib.request
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent
LOGS_DIR = ROOT_DIR / "logs"
DATA_DIR = ROOT_DIR / "data"
SERVER_JS = ROOT_DIR / "server.js"
ENV_FILE = ROOT_DIR / ".env"
DAEMON_LOG = LOGS_DIR / "daemon.log"
SERVER_LOG = LOGS_DIR / "server.log"
SERVER_ERR = LOGS_DIR / "server-err.log"
DAEMON_PID_FILE = DATA_DIR / "daemon.pid"

CREATE_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
ERROR_ALREADY_EXISTS = 183
MAX_LOG_BYTES = 5 * 1024 * 1024

LOGS_DIR.mkdir(parents=True, exist_ok=True)
DATA_DIR.mkdir(parents=True, exist_ok=True)


def _load_env() -> dict[str, str]:
    env = os.environ.copy()
    if ENV_FILE.is_file():
        for raw in ENV_FILE.read_text(encoding="utf-8", errors="ignore").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip().strip('"').strip("'")
            if k and k not in env:
                env[k] = v
    return env


def _log(msg: str) -> None:
    try:
        if DAEMON_LOG.exists() and DAEMON_LOG.stat().st_size > MAX_LOG_BYTES:
            DAEMON_LOG.write_text("", encoding="utf-8")
        ts = time.strftime("%Y-%m-%d %H:%M:%S")
        with open(DAEMON_LOG, "a", encoding="utf-8") as fh:
            fh.write(f"[{ts}] {msg}\n")
    except Exception:
        pass


def _rotate_if_large(p: Path) -> None:
    try:
        if p.exists() and p.stat().st_size > MAX_LOG_BYTES:
            p.write_text("", encoding="utf-8")
    except Exception:
        pass


def _hidden_startupinfo():
    si = subprocess.STARTUPINFO()
    si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    si.wShowWindow = 0
    return si


def _http_ok(url: str, timeout: float = 2.0) -> bool:
    try:
        req = urllib.request.Request(url, method="GET")
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(req, timeout=timeout) as resp:
            return resp.status == 200
    except Exception:
        return False


def _acquire_mutex():
    kernel32 = ctypes.windll.kernel32
    handle = kernel32.CreateMutexW(None, False, "Local\\EasyPubWebServerDaemon_v1")
    if not handle:
        return None
    if kernel32.GetLastError() == ERROR_ALREADY_EXISTS:
        kernel32.CloseHandle(handle)
        return None
    return handle


def _find_node() -> str:
    found = shutil.which("node")
    if found:
        return found
    for cand in (r"C:\Program Files\nodejs\node.exe", r"C:\Program Files (x86)\nodejs\node.exe"):
        if os.path.isfile(cand):
            return cand
    return "node"


def _find_cloudflared(env: dict[str, str]) -> str:
    custom = env.get("CLOUDFLARED_BIN", "").strip()
    if custom and os.path.isfile(custom):
        return custom
    local_bin = ROOT_DIR / "cloudflared.exe"
    if local_bin.is_file():
        return str(local_bin)
    return shutil.which("cloudflared") or ""


def _spawn_node(env: dict[str, str]):
    _rotate_if_large(SERVER_LOG)
    _rotate_if_large(SERVER_ERR)
    out_f = open(SERVER_LOG, "a", encoding="utf-8", errors="replace")
    err_f = open(SERVER_ERR, "a", encoding="utf-8", errors="replace")
    proc = subprocess.Popen(
        [_find_node(), str(SERVER_JS)],
        cwd=str(ROOT_DIR),
        env=env,
        stdin=subprocess.DEVNULL,
        stdout=out_f,
        stderr=err_f,
        creationflags=CREATE_NO_WINDOW,
        startupinfo=_hidden_startupinfo(),
    )
    _log(f"Started node server.js (PID={proc.pid})")
    return proc, out_f, err_f


def _spawn_tunnel(env: dict[str, str]):
    cf_bin = _find_cloudflared(env)
    if not cf_bin:
        return None, None
    token = env.get("CLOUDFLARED_TOKEN", "").strip()
    cfg_path = env.get("CLOUDFLARED_CONFIG", "").strip()
    tunnel_name = env.get("CLOUDFLARED_TUNNEL_NAME", "").strip()

    if token:
        cmd = [cf_bin, "tunnel", "--no-autoupdate", "run", "--token", token]
    elif cfg_path and os.path.isfile(cfg_path):
        cmd = [cf_bin, "tunnel", "--no-autoupdate", "--config", cfg_path, "run"]
        if tunnel_name:
            cmd.append(tunnel_name)
    else:
        return None, None

    cf_log = LOGS_DIR / "cloudflared.log"
    _rotate_if_large(cf_log)
    lf = open(cf_log, "a", encoding="utf-8", errors="replace")
    t_env = env.copy()
    t_env["NO_PROXY"] = "127.0.0.1,localhost"
    t_env["no_proxy"] = "127.0.0.1,localhost"
    proc = subprocess.Popen(
        cmd,
        cwd=str(ROOT_DIR),
        env=t_env,
        stdin=subprocess.DEVNULL,
        stdout=lf,
        stderr=subprocess.STDOUT,
        creationflags=CREATE_NO_WINDOW,
        startupinfo=_hidden_startupinfo(),
    )
    _log(f"Started cloudflared tunnel (PID={proc.pid})")
    return proc, lf


def _stop_proc(proc, files=()):
    if proc is not None and proc.poll() is None:
        try:
            proc.terminate()
            proc.wait(timeout=3.0)
        except Exception:
            try:
                proc.kill()
            except Exception:
                pass
    for fh in files:
        if fh is not None:
            try:
                fh.close()
            except Exception:
                pass


def main() -> int:
    mutex = _acquire_mutex()
    if not mutex:
        return 0
    try:
        DAEMON_PID_FILE.write_text(str(os.getpid()), encoding="utf-8")
    except Exception:
        pass

    env = _load_env()
    port = int(env.get("EASYPUB_WEB_PORT", "8766") or "8766")
    _log(f"EasyPub Web Server silent daemon started (PID={os.getpid()}, port={port})")

    node_proc, node_files = None, ()
    cf_proc, cf_files = None, ()
    stopping = False

    def _on_sig(_s, _f):
        nonlocal stopping
        stopping = True

    for sig in (signal.SIGTERM, signal.SIGINT):
        try:
            signal.signal(sig, _on_sig)
        except Exception:
            pass

    try:
        while not stopping:
            if node_proc is not None and node_proc.poll() is not None:
                _log(f"Node server exited ({node_proc.returncode}), restarting...")
                _stop_proc(node_proc, node_files)
                node_proc, node_files = None, ()

            if node_proc is None and not _http_ok(f"http://127.0.0.1:{port}/health", timeout=1.5):
                try:
                    node_proc, out_f, err_f = _spawn_node(env)
                    node_files = (out_f, err_f)
                except Exception as exc:
                    _log(f"Failed to spawn node: {exc}")

            if cf_proc is not None and cf_proc.poll() is not None:
                _log(f"cloudflared exited ({cf_proc.returncode}), restarting...")
                _stop_proc(cf_proc, cf_files)
                cf_proc, cf_files = None, ()

            if cf_proc is None and (env.get("CLOUDFLARED_TOKEN") or env.get("CLOUDFLARED_CONFIG")):
                try:
                    cf_proc, cf_lf = _spawn_tunnel(env)
                    cf_files = (cf_lf,) if cf_lf else ()
                except Exception as exc:
                    _log(f"Failed to spawn cloudflared: {exc}")

            for _ in range(20):
                if stopping:
                    break
                time.sleep(0.5)
    finally:
        _stop_proc(cf_proc, cf_files)
        _stop_proc(node_proc, node_files)
        _log("EasyPub Web Server silent daemon stopped.")
        try:
            ctypes.windll.kernel32.CloseHandle(mutex)
        except Exception:
            pass
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
