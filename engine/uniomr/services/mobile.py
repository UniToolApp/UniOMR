"""The phone as a scanner.

The app opens a small web server on the local network (Wi-Fi) and shows a QR
code. The phone opens the page, takes photos of the answer sheets with its
camera and sends them; they arrive as imported scans of the chosen exam. No
internet, no app to install. The server lives only while the window on the
desktop is open, and only a link with the session's random token works.
"""

from __future__ import annotations

import base64
import json
import secrets
import socket
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

import cv2
import numpy as np

from .base import ServiceError

MAX_UPLOAD = 40 << 20  # one photo
IDLE_LIMIT = 2 * 3600  # seconds without activity before the session closes
DEFAULT_PORT = 8790


def lan_addresses() -> list[str]:
    """This computer's addresses on the local network (best first)."""
    found: list[str] = []
    try:  # the interface the system would use to go out (no packet is sent)
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("10.255.255.255", 1))
            found.append(s.getsockname()[0])
    except OSError:
        pass
    try:
        for ip in socket.gethostbyname_ex(socket.gethostname())[2]:
            if ip not in found:
                found.append(ip)
    except OSError:
        pass
    private = [ip for ip in found if ip.startswith(("192.168.", "10.", "172.")) and not ip.startswith("127.")]
    return private or [ip for ip in found if not ip.startswith("127.")] or ["127.0.0.1"]


def qr_svg(text: str) -> str:
    from reportlab.graphics.barcode import qrencoder as q

    code = q.QRCode(None, q.QRErrorCorrectLevel.M)
    code.addData(text)
    code.make()
    n = code.getModuleCount()
    quiet = 3
    cells = "".join(f"M{c + quiet},{r + quiet}h1v1h-1z" for r in range(n) for c in range(n) if code.isDark(r, c))
    size = n + 2 * quiet
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}" shape-rendering="crispEdges">'
            f'<rect width="{size}" height="{size}" fill="#fff"/><path d="{cells}" fill="#000"/></svg>')


def _thumb(data: bytes) -> str | None:
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        return None
    h, w = img.shape[:2]
    s = 220 / max(h, w)
    small = cv2.resize(img, (max(1, int(w * s)), max(1, int(h * s))), interpolation=cv2.INTER_AREA)
    ok, buf = cv2.imencode(".jpg", small, [cv2.IMWRITE_JPEG_QUALITY, 70])
    return base64.b64encode(buf.tobytes()).decode() if ok else None


class MobileMixin:
    db: Any
    dirs: Any
    _mobile: dict | None = None
    _mobile_server: ThreadingHTTPServer | None = None
    _mobile_lock = threading.Lock()

    # ------------------------------------------------------------------ RPC
    def mobile_start(self, exam_id: int, port: int | None = None) -> dict:
        exam = self._exam_row(exam_id)  # type: ignore[attr-defined]
        with self._mobile_lock:
            if self._mobile_server is None:
                self._mobile_server = self._mobile_listen(port or DEFAULT_PORT)
            same = self._mobile and self._mobile["exam_id"] == exam["id"]
            if not same:
                self._mobile = {"exam_id": exam["id"], "exam_name": exam["name"], "token": secrets.token_urlsafe(12),
                                "received": [], "seen": 0.0, "started": time.time(), "active": time.time()}
        return self.mobile_status()

    def mobile_status(self) -> dict:
        m = self._mobile
        srv = self._mobile_server
        if not m or not srv:
            return {"active": False}
        if time.time() - m["active"] > IDLE_LIMIT:
            self.mobile_stop()
            return {"active": False, "expired": True}
        port = srv.server_address[1]
        hosts = lan_addresses()
        urls = [f"http://{h}:{port}/m/{m['token']}" for h in hosts]
        return {"active": True, "exam_id": m["exam_id"], "exam_name": m["exam_name"], "url": urls[0], "urls": urls,
                "qr_svg": qr_svg(urls[0]), "port": port, "received": m["received"][-60:], "count": len(m["received"]),
                "phone_seen": m["seen"], "phone_online": time.time() - m["seen"] < 12}

    def mobile_stop(self) -> dict:
        with self._mobile_lock:
            srv, self._mobile_server, self._mobile = self._mobile_server, None, None
        if srv:
            threading.Thread(target=srv.shutdown, daemon=True).start()
        return {"active": False}

    # ------------------------------------------------------------------ server
    def _mobile_listen(self, port: int) -> ThreadingHTTPServer:
        services = self

        class Handler(BaseHTTPRequestHandler):
            server_version = "UniOMR"

            def log_message(self, *a: Any) -> None:  # quiet
                pass

            def _session(self) -> tuple[dict | None, list[str]]:
                parts = [unquote(x) for x in urlparse(self.path).path.split("/") if x]
                m = services._mobile
                if len(parts) < 2 or parts[0] != "m" or not m or not secrets.compare_digest(parts[1], m["token"]):
                    return None, parts
                m["seen"] = m["active"] = time.time()
                return m, parts[2:]

            def _send(self, code: int, body: bytes, ctype: str) -> None:
                self.send_response(code)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(body)

            def _json(self, obj: dict, code: int = 200) -> None:
                self._send(code, json.dumps(obj, ensure_ascii=False).encode(), "application/json; charset=utf-8")

            def do_GET(self) -> None:  # noqa: N802
                m, rest = self._session()
                if not m:
                    return self._send(404, "Not found".encode(), "text/plain")
                if rest == ["ping"]:
                    return self._json({"count": len(m["received"]), "exam": m["exam_name"]})
                if not rest:
                    return self._send(200, PAGE.replace("{{EXAM}}", _esc(m["exam_name"])).encode(), "text/html; charset=utf-8")
                self._send(404, b"Not found", "text/plain")

            def do_POST(self) -> None:  # noqa: N802
                m, rest = self._session()
                if not m or rest != ["up"]:
                    return self._send(404, b"Not found", "text/plain")
                n = int(self.headers.get("Content-Length") or 0)
                if n <= 0 or n > MAX_UPLOAD:
                    return self._json({"ok": False, "error": "too_large"}, 413)
                data = self.rfile.read(n)
                q = parse_qs(urlparse(self.path).query)
                name = (q.get("name") or ["phone.jpg"])[0][:80]
                try:
                    out = services._mobile_receive(m, data, name)
                except ServiceError as exc:
                    return self._json({"ok": False, "error": str(exc)}, 400)
                except Exception as exc:  # noqa: BLE001
                    return self._json({"ok": False, "error": f"{type(exc).__name__}: {exc}"}, 500)
                self._json({"ok": True, **out})

        last: OSError | None = None
        for p in (port, 0):
            try:
                srv = ThreadingHTTPServer(("0.0.0.0", p), Handler)
                srv.daemon_threads = True
                threading.Thread(target=srv.serve_forever, name="mobile-scanner", daemon=True).start()
                return srv
            except OSError as exc:
                last = exc
        raise ServiceError("mobile_port", f"Cannot open the phone connection: {last}")

    def _mobile_receive(self, m: dict, data: bytes, name: str) -> dict:
        if cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_GRAYSCALE) is None:
            raise ServiceError("bad_image", "Not a photo the app can read")
        ext = ".png" if data[:4] == b"\x89PNG" else ".jpg"
        stem = name.rsplit(".", 1)[0] or "phone"
        res = self.scan_import(m["exam_id"], [{"name": f"{stem}-{uuid.uuid4().hex[:6]}{ext}",  # type: ignore[attr-defined]
                                              "data_base64": base64.b64encode(data).decode()}])
        item = {"at": time.time(), "name": name, "paper_ids": res["added"], "duplicate": bool(res["duplicates"]), "thumb": _thumb(data)}
        m["received"].append(item)
        return {"added": len(res["added"]), "duplicate": item["duplicate"], "count": len(m["received"])}


def _esc(s: str) -> str:
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")


PAGE = r"""<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#1f6f4a"><title>UniOMR — تصوير الأوراق</title>
<style>
:root{--a:#1f6f4a;--a2:#e3f3ea;--fg:#14201a;--mu:#66736c;--bd:#dfe6e2}
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif;background:#f3f6f4;color:var(--fg)}
header{background:#0f1a15;color:#fff;padding:18px 18px 22px}
header b{font-size:20px;letter-spacing:.3px}header div{opacity:.75;font-size:14px;margin-top:4px}
main{padding:16px;max-width:560px;margin:auto}
.big{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;border:0;border-radius:18px;padding:22px;font-size:20px;font-weight:700;
 background:var(--a);color:#fff;box-shadow:0 8px 24px rgba(31,111,74,.35);margin-top:6px}
.sec{background:#fff;border:1px solid var(--bd);color:var(--fg);box-shadow:none;font-size:16px;padding:15px;margin-top:10px}
.tip{background:#fff;border:1px solid var(--bd);border-radius:14px;padding:12px 14px;font-size:14px;color:var(--mu);line-height:1.7;margin:14px 0}
.count{display:flex;align-items:baseline;gap:8px;margin:18px 2px 8px;font-weight:700}.count span{font-size:34px;color:var(--a)}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.it{position:relative;aspect-ratio:.72;border-radius:10px;overflow:hidden;background:#e7ece9;animation:pop .35s ease-out both}
.it img{width:100%;height:100%;object-fit:cover}.it i{position:absolute;inset:auto 6px 6px auto;width:24px;height:24px;border-radius:50%;
 display:flex;align-items:center;justify-content:center;font-style:normal;font-size:14px;color:#fff;background:#888}
.ok i{background:var(--a)}.bad i{background:#b3261e}.dup i{background:#b07a00}
.it.up::after{content:"";position:absolute;inset:0;background:linear-gradient(180deg,transparent,rgba(255,255,255,.7),transparent);animation:sweep 1s infinite}
@keyframes pop{from{transform:scale(.6);opacity:0}to{transform:none;opacity:1}}@keyframes sweep{from{transform:translateY(-100%)}to{transform:translateY(100%)}}
input{display:none}.foot{color:var(--mu);font-size:12px;text-align:center;margin:22px 0}
</style></head><body>
<header><b>UniOMR · صوّر الأوراق</b><div>{{EXAM}}</div></header>
<main>
 <label class="big"><input id="cam" type="file" accept="image/*" capture="environment">📷 صوّر ورقة</label>
 <label class="big sec"><input id="lib" type="file" accept="image/*" multiple>🖼️ اختر من الصور</label>
 <div class="tip">خلّي الورقة كلها بالصورة والمربعات السود الأربعة واضحة، على سطح مستوي وبضوء زين، وصوّر من فوق مباشرة. كل صورة توصل للبرنامج على الحاسبة فوراً.</div>
 <div class="count"><span id="n">0</span> ورقة وصلت</div>
 <div class="grid" id="g"></div>
 <div class="foot">الاتصال مباشر ويّا الحاسبة على نفس الشبكة — بدون إنترنت</div>
</main>
<script>
const base = location.pathname.replace(/\/$/, "");
const g = document.getElementById("g"), n = document.getElementById("n");
let queue = Promise.resolve();
function shrink(file){return new Promise((res,rej)=>{const url=URL.createObjectURL(file);const im=new Image();
 im.onload=()=>{const s=Math.min(1,2600/Math.max(im.width,im.height));const c=document.createElement("canvas");c.width=Math.round(im.width*s);c.height=Math.round(im.height*s);
 c.getContext("2d").drawImage(im,0,0,c.width,c.height);URL.revokeObjectURL(url);c.toBlob(b=>b?res(b):rej(),"image/jpeg",0.9)};im.onerror=rej;im.src=url;});}
function add(file){const d=document.createElement("div");d.className="it up";const img=document.createElement("img");img.src=URL.createObjectURL(file);
 const i=document.createElement("i");i.textContent="…";d.append(img,i);g.prepend(d);
 queue=queue.then(async()=>{try{const blob=await shrink(file);const r=await fetch(base+"/up?name="+encodeURIComponent(file.name||"photo.jpg"),{method:"POST",body:blob});
  const j=await r.json();d.classList.remove("up");if(!j.ok)throw new Error(j.error);d.classList.add(j.duplicate?"dup":"ok");i.textContent=j.duplicate?"=":"✓";n.textContent=j.count;
  if(navigator.vibrate)navigator.vibrate(30);}catch(e){d.classList.remove("up");d.classList.add("bad");i.textContent="!";}});}
for(const id of ["cam","lib"])document.getElementById(id).addEventListener("change",e=>{for(const f of e.target.files)add(f);e.target.value="";});
setInterval(()=>fetch(base+"/ping").then(r=>r.json()).then(j=>{n.textContent=j.count}).catch(()=>{}),8000);
fetch(base+"/ping").then(r=>r.json()).then(j=>{n.textContent=j.count});
</script></body></html>"""
