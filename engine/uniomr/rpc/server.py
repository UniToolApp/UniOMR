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

    def handle(self, request: Any) -> dict:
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
    out = sys.stdout
    # Keep stdout exclusively for protocol messages.
    sys.stdout = sys.stderr
    lock = threading.Lock()
    print(json.dumps({"event": "ready"}), file=out, flush=True)
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except json.JSONDecodeError:
            resp = {"id": None, "error": {"code": "parse_error", "message": "Invalid JSON", "data": None}}
        else:
            resp = dispatcher.handle(req)
        with lock:
            out.write(json.dumps(resp, ensure_ascii=False) + "\n")
            out.flush()


def serve_http(dispatcher: Dispatcher, host: str, port: int) -> None:
    if host not in ("127.0.0.1", "localhost", "::1"):
        raise SystemExit("The development HTTP bridge only binds to localhost")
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
    print(f"UniOMR engine (dev HTTP bridge) on http://{host}:{port}/rpc — data: {dispatcher.services.dirs.root}", file=sys.stderr)
    server.serve_forever()


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(prog="uniomr-engine", description="UniOMR offline engine")
    ap.add_argument("--data-dir", help="Data directory (default: platform app-data/UniOMR or $UNIOMR_DATA_DIR)")
    mode = ap.add_mutually_exclusive_group()
    mode.add_argument("--stdio", action="store_true", help="Serve JSON-RPC over stdin/stdout (default)")
    mode.add_argument("--http", metavar="HOST:PORT", help="Development HTTP bridge, e.g. 127.0.0.1:8765")
    args = ap.parse_args(argv)
    services = Services(DataDirs(Path(args.data_dir)) if args.data_dir else None)
    dispatcher = Dispatcher(services)
    if args.http:
        host, _, port = args.http.rpartition(":")
        serve_http(dispatcher, host or "127.0.0.1", int(port))
    else:
        serve_stdio(dispatcher)


if __name__ == "__main__":
    main()
