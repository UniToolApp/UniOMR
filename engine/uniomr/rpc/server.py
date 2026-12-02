"""JSON-RPC entry point for the UniOMR engine.

Two transports, same protocol (one JSON object per request/response):

* ``--stdio`` (production): the Tauri shell launches the engine as a sidecar
  process and exchanges newline-delimited JSON over stdin/stdout.
* ``--http HOST:PORT`` (development only): lets the Vite dev server talk to
  the engine from a normal browser. Binds to 127.0.0.1 and only accepts
  requests from localhost origins.

Request:  {"id": 1, "method": "templates.list", "params": {...}}
Response: {"id": 1, "result": ...}  or  {"id": 1, "error": {"code", "message", "data"}}
"""

from __future__ import annotations

import argparse
import json
import sys
import threading
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from ..paths import DataDirs
from ..services.app import METHODS, ServiceError, Services


class Dispatcher:
    """Routes requests to :class:`Services`.

    Calls are serialised: PDFium and ReportLab keep process-global state and
    are not thread-safe, and a single local user gains nothing from parallel
    engine calls.
    """

    def __init__(self, services: Services) -> None:
        self.services = services
        self._lock = threading.Lock()

    # Quick, database-only reads the UI polls (progress, lists, the grid):
    # they never wait behind a long call. The database has its own lock.
    UNLOCKED = frozenset({"scan.job_status", "scan.job_cancel", "scan.list", "scan.grid", "exams.list", "exams.get", "folders.list",
                          "students.list", "students.facets", "results.summary", "results.list", "templates.list", "system.info",
                          "omr.params_get", "nav.badges"})

    def handle(self, request: Any) -> dict:
        if isinstance(request, dict) and request.get("method") in self.UNLOCKED:
            return self._handle(request)
        with self._lock:
            return self._handle(request)

    def _handle(self, request: Any) -> dict:
        rid = request.get("id") if isinstance(request, dict) else None
        try:
            if not isinstance(request, dict) or not isinstance(request.get("method"), str):
                raise ServiceError("bad_request", "Request must be an object with a method")
            name = METHODS.get(request["method"])
            if not name:
                raise ServiceError("unknown_method", f"Unknown method {request['method']}")
            params = request.get("params") or {}
            if not isinstance(params, dict):
                raise ServiceError("bad_request", "params must be an object")
            result = getattr(self.services, name)(**params)
            return {"id": rid, "result": result}
        except ServiceError as exc:
            return {"id": rid, "error": {"code": exc.code, "message": str(exc), "data": exc.data}}
        except TypeError as exc:
            return {"id": rid, "error": {"code": "bad_params", "message": str(exc), "data": None}}
        except Exception as exc:  # pragma: no cover - logged and reported, never crashes the engine
            tb = traceback.format_exc()
            try:
                self.services.db.log("error", "rpc", f"{type(exc).__name__}: {exc}", {"method": request.get("method"), "traceback": tb})
            except Exception:
                pass
            return {"id": rid, "error": {"code": "internal", "message": f"{type(exc).__name__}: {exc}", "data": None}}


def serve_stdio(dispatcher: Dispatcher) -> None:
    """Newline-delimited JSON over stdin/stdout, always UTF-8.

    Byte streams are used directly: on Windows the text streams of a piped
    process default to the ANSI code page (e.g. cp1252/cp1256), which would
    corrupt or fail on Arabic text.
    """
    import os

    # The protocol uses private copies of the stdin/stdout pipes; fd 0 becomes
    # NUL and fd 1 goes to stderr. Worker processes started later therefore
    # never touch the protocol pipes: on Windows a child process that inspects
    # an inherited pipe while this process is blocked reading it hangs at
    # start-up (the grading run used to stall there), and stray prints can
    # never corrupt the protocol.
    inp = os.fdopen(os.dup(0), "rb")
    out = os.fdopen(os.dup(1), "wb")
    try:
        null = os.open(os.devnull, os.O_RDONLY)
        os.dup2(null, 0)
        os.close(null)
        os.dup2(2, 1)
    except OSError:
        pass
    sys.stdin = open(os.devnull, encoding="utf-8")  # noqa: SIM115
    sys.stdout = sys.stderr
    lock = threading.Lock()

    def send(obj: dict) -> None:
        with lock:
            out.write(json.dumps(obj, ensure_ascii=False).encode("utf-8") + b"\n")
            out.flush()

    # Requests are handled concurrently (responses carry their id), so a long
    # call never holds up the quick ones the UI makes meanwhile.
    from concurrent.futures import ThreadPoolExecutor

    pool = ThreadPoolExecutor(max_workers=8, thread_name_prefix="rpc")
    send({"event": "ready"})
    for raw in iter(inp.readline, b""):
        line = raw.decode("utf-8", errors="replace").strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except json.JSONDecodeError:
            send({"id": None, "error": {"code": "parse_error", "message": "Invalid JSON", "data": None}})
            continue
        pool.submit(lambda r=req: send(dispatcher.handle(r)))
    pool.shutdown(wait=True)


MIME = {".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml",
        ".png": "image/png", ".woff2": "font/woff2", ".woff": "font/woff", ".ico": "image/x-icon", ".json": "application/json"}


def default_web_dir() -> Path | None:
    """Built UI (app/dist) next to the engine checkout, or $UNIOMR_WEB_DIR."""
    import os

    env = os.environ.get("UNIOMR_WEB_DIR")
    cands = [Path(env)] if env else []
    cands.append(Path(__file__).resolve().parents[3] / "app" / "dist")
    if getattr(sys, "_MEIPASS", None):
        cands.append(Path(sys._MEIPASS) / "web")
    return next((c for c in cands if (c / "index.html").exists()), None)


def serve_http(dispatcher: Dispatcher, host: str, port: int, web_dir: Path | None = None) -> None:
    if host not in ("127.0.0.1", "localhost", "::1"):
        raise SystemExit("The HTTP server only binds to localhost (this computer)")
    allowed = ("http://localhost", "http://127.0.0.1")

    class Handler(BaseHTTPRequestHandler):
        def _origin_ok(self) -> bool:
            origin = self.headers.get("Origin")
            return origin is None or origin.startswith(allowed)

        def _cors(self) -> None:
            origin = self.headers.get("Origin")
            if origin and origin.startswith(allowed):
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Access-Control-Allow-Headers", "Content-Type")
                self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")

        def do_OPTIONS(self) -> None:  # noqa: N802
            self.send_response(204 if self._origin_ok() else 403)
            self._cors()
            self.end_headers()

        def do_GET(self) -> None:  # noqa: N802
            if not web_dir:
                self.send_response(404)
                self.end_headers()
                return
            rel = self.path.split("?", 1)[0].split("#", 1)[0].lstrip("/") or "index.html"
            target = (web_dir / rel).resolve()
            if not str(target).startswith(str(web_dir.resolve())) or not target.is_file():
                target = web_dir / "index.html"
            body = target.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", MIME.get(target.suffix, "application/octet-stream"))
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-cache" if target.suffix == ".html" else "max-age=31536000, immutable")
            self.end_headers()
            self.wfile.write(body)

        def do_POST(self) -> None:  # noqa: N802
            if self.path != "/rpc" or not self._origin_ok():
                self.send_response(403)
                self.end_headers()
                return
            length = int(self.headers.get("Content-Length") or 0)
            try:
                req = json.loads(self.rfile.read(length) or b"{}")
            except json.JSONDecodeError:
                req = None
            body = json.dumps(dispatcher.handle(req), ensure_ascii=False).encode("utf-8")
            self.send_response(200)
            self._cors()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, fmt: str, *args: Any) -> None:
            pass

    server = ThreadingHTTPServer((host, port), Handler)
    where = f"http://{host}:{port}/" if web_dir else f"http://{host}:{port}/rpc"
    print(f"UniOMR on {where} — data: {dispatcher.services.dirs.root}", file=sys.stderr)
    server.serve_forever()


def _setup_stderr_log(data_dir: Path) -> None:
    """Mirror stderr (tracebacks, warnings) into logs/engine.log for support."""
    try:
        log_dir = data_dir / "logs"
        log_dir.mkdir(parents=True, exist_ok=True)
        f = open(log_dir / "engine.log", "a", encoding="utf-8", buffering=1)  # noqa: SIM115

        class Tee:
            def __init__(self, *streams):
                self.streams = [s for s in streams if s]

            def write(self, data):
                for s in self.streams:
                    try:
                        s.write(data)
                    except Exception:  # noqa: BLE001
                        pass
                return len(data)

            def flush(self):
                for s in self.streams:
                    try:
                        s.flush()
                    except Exception:  # noqa: BLE001
                        pass

        sys.stderr = Tee(sys.stderr, f)
    except OSError:
        pass


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(prog="uniomr-engine", description="UniOMR offline engine")
    ap.add_argument("--data-dir", help="Data directory (default: platform app-data/UniOMR or $UNIOMR_DATA_DIR)")
    mode = ap.add_mutually_exclusive_group()
    mode.add_argument("--stdio", action="store_true", help="Serve JSON-RPC over stdin/stdout (default)")
    mode.add_argument("--http", metavar="HOST:PORT", help="Development HTTP bridge, e.g. 127.0.0.1:8765")
    mode.add_argument("--web", nargs="?", const="127.0.0.1:8765", metavar="HOST:PORT",
                      help="Run the whole app as a local website in the browser (default 127.0.0.1:8765)")
    ap.add_argument("--no-browser", action="store_true", help="With --web: do not open the browser")
    args = ap.parse_args(argv)
    dirs = DataDirs(Path(args.data_dir)) if args.data_dir else DataDirs()
    _setup_stderr_log(dirs.ensure().root)
    try:
        services = Services(dirs)
    except Exception:
        traceback.print_exc()
        raise
    dispatcher = Dispatcher(services)
    if args.web:
        web_dir = default_web_dir()
        if not web_dir:
            raise SystemExit("Built UI not found. Run `npm run build` in app/ or set UNIOMR_WEB_DIR.")
        host, _, port = args.web.rpartition(":")
        host = host or "127.0.0.1"
        if not args.no_browser:
            import threading as _t
            import webbrowser

            _t.Timer(1.0, lambda: webbrowser.open(f"http://{host}:{port}/")).start()
        serve_http(dispatcher, host, int(port), web_dir)
    elif args.http:
        host, _, port = args.http.rpartition(":")
        serve_http(dispatcher, host or "127.0.0.1", int(port))
    else:
        serve_stdio(dispatcher)


if __name__ == "__main__":
    main()
